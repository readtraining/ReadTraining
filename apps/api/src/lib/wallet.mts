import { sql, walletEntries } from '@readtraining/db'

import { logActivity } from './activity.mjs'
import type { db as Db } from './db.mjs'

// A learner's wallet (M4-44, plan W1–W6): credit Read Training gives (an admin's, with a note: W1), spent at checkout (Pay takes it
// under a lock on the wallet, W6: checkout/start.mts) and given back when a payment fails or its hold runs out (checkout/holds.mts).
// Every change is one line in `wallet_entries`, which can't be edited or deleted (W5); the balance is their sum. It never expires and
// can't be taken out as cash (W3–W4). Read by the learner's Account › Wallet (me.wallet) and the admin's learner page. A refund or
// cancellation our team records on an order paid partly or wholly from the wallet puts that share back in it (audit Q5: there is no
// card to refund it to; the card's share is refunded in Stripe, plan M13): `returnWalletShare`, from admin/money.mts.

type Writer = Pick<typeof Db, 'execute'>
type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]

export type WalletEntry = { at: string; amountPence: number; kind: 'credit' | 'spend' | 'return'; booking: string | null; note: string | null }

/** The balance (pence) and the movements, newest first (the last 200). */
export async function walletOf(db: Writer, userId: string): Promise<{ balancePence: number; entries: WalletEntry[] }> {
  const [b] = await db.execute<{ balance: number }>(sql`select coalesce(sum(amount_pence), 0)::int balance from public.wallet_entries where user_id = ${userId}::uuid`)
  const rows = await db.execute<{ at: string; amount_pence: number; kind: WalletEntry['kind']; booking: string | null; note: string | null }>(sql`
    select w.at, w.amount_pence, w.kind::text kind, p.ref booking, w.note
    from public.wallet_entries w left join public.payments p on p.id = w.payment_id
    where w.user_id = ${userId}::uuid order by w.at desc, w.id desc limit 200`)
  return {
    balancePence: b?.balance ?? 0,
    entries: rows.map((r) => ({ at: new Date(r.at).toISOString(), amountPence: r.amount_pence, kind: r.kind, booking: r.booking, note: r.note })),
  }
}

/**
 * The wallet's share of `amount` given back on an order (pence): the order took `walletPence` of the `paidPence` the buyer paid from
 * the wallet, `returnedPence` of it has come back already and `givenPence` of the whole has been given back before. In the same
 * share as the wallet paid; the last piece (everything paid now given back) takes all the wallet part still out, so the pennies
 * rounded on the way always come home.
 *
 * The card part keeps its own "left" (system review S6, 30 Dec): what was given back besides the wallet's returns was card money (a
 * lost dispute is all card, a refund recorded from Stripe's dashboard too), so the wallet takes at least what the card can no longer
 * cover, and never more than is still out nor more than `amount`. So card + wallet never get back more than was paid. `clamped`: the
 * two bounds crossed, which only inconsistent figures can do (a dispute reinstated after it was lost, say); the upper wins, never
 * over-returning, and the caller logs it (the architect's R5).
 */
export function walletShare(walletPence: number, returnedPence: number, paidPence: number, givenPence: number, amount: number): { pence: number; clamped: boolean } {
  const out = Math.max(0, walletPence - returnedPence)
  if (!out || amount <= 0 || paidPence <= 0) return { pence: 0, clamped: false }
  const cardLeft = Math.max(0, paidPence - walletPence - Math.max(0, givenPence - returnedPence))
  const lower = Math.max(0, amount - cardLeft)
  const upper = Math.min(out, amount)
  if (lower > upper) return { pence: upper, clamped: true }
  const share = givenPence + amount >= paidPence ? out : Math.round((amount * walletPence) / paidPence)
  return { pence: Math.min(upper, Math.max(lower, share)), clamped: false }
}
export const walletShareOf = (walletPence: number, returnedPence: number, paidPence: number, givenPence: number, amount: number): number =>
  walletShare(walletPence, returnedPence, paidPence, givenPence, amount).pence

/**
 * How `amount` (pence) given back on an order reaches the buyer (admin money: howBack, which reads the order). The wallet's share
 * goes back by itself; the rest our team pays: in Stripe when Stripe charged the online payment, by bank transfer for a staff
 * booking (not online), and nothing outside for an online booking Stripe charged nothing for. Amounts in pounds, for the screens.
 */
// outside and wallet in pounds (the pages' figures); outsidePence the same outside share in whole pence, which is what a refund saves
// (back_outside_pence, M5-15) and sends to Stripe, never converted back from pounds
export type HowBack = { via: 'stripe' | 'bank' | 'none'; outside: number; wallet: number; outsidePence: number }
export function howBackOf(o: { online: boolean; charged: boolean; spent: boolean; walletPence: number; returnedPence: number; paidPence: number; givenPence: number }, amount: number): HowBack {
  const wallet = o.online && o.spent ? walletShareOf(o.walletPence, o.returnedPence, o.paidPence, o.givenPence, amount) : 0
  // nothing left for the card once the wallet's share is back (a penny refund on a mostly-wallet booking, rounded): nothing to send
  // outside, so `none`, never Stripe for £0 (the refunds_back check refuses it)
  const via = !o.online ? 'bank' : o.charged && amount - wallet > 0 ? 'stripe' : 'none'
  const outsidePence = via === 'none' ? 0 : amount - wallet
  return { via, outside: outsidePence / 100, wallet: wallet / 100, outsidePence }
}

/** Puts the wallet's share of a refund or cancellation of `amount` (pence) on order `orderId` back in the buyer's wallet. When the
 *  buyer's account has been closed since (J3), nothing is written (a wallet nobody can open), the share is logged as lost
 *  (refund.wallet_lost, Important), and it is never paid out another way (W4). `refundId` names the refund it belongs to. */
export async function returnWalletShare(tx: Tx, orderId: string, paidPence: number, givenPence: number, amount: number, note: string, refundId: string | null = null): Promise<number> {
  const [o] = await tx.execute<{ wallet_pence: number; payment_id: string | null; user_id: string | null; returned: number; ref: string; provider_id: string; alive: boolean }>(sql`
    select o.wallet_pence, o.payment_id, s.user_id, o.ref, o.provider_id, exists (select 1 from auth.users u where u.id = s.user_id) alive,
           (select coalesce(sum(r.amount_pence), 0) from public.wallet_entries r where r.order_id = o.id and r.kind = 'return')::int returned
    from public.orders o left join public.wallet_entries s on s.payment_id = o.payment_id and s.kind = 'spend'
    where o.id = ${orderId}::uuid`)
  if (!o?.user_id || !o.payment_id || !o.wallet_pence) return 0
  const { pence: back, clamped } = walletShare(o.wallet_pence, o.returned, paidPence, givenPence, amount)
  // figures that can't all be true (R5): the share was capped, never over-returned; our team looks at the order
  if (clamped) await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: o.provider_id, action: 'refund.wallet_share_clamped', targetType: 'order', targetId: o.ref, metadata: { pounds: (back / 100).toFixed(2), amount: (amount / 100).toFixed(2), wallet: (o.wallet_pence / 100).toFixed(2), returned: (o.returned / 100).toFixed(2), paid: (paidPence / 100).toFixed(2), given: (givenPence / 100).toFixed(2), ...(refundId ? { refund: refundId } : {}) }, ip: null })
  if (back > 0 && !o.alive) {
    await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: o.provider_id, action: 'refund.wallet_lost', targetType: 'order', targetId: o.ref, metadata: { pounds: (back / 100).toFixed(2), ...(refundId ? { refund: refundId } : {}) }, ip: null })
    return 0
  }
  if (back > 0) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`wallet:${o.user_id}`}))`)
    await tx.insert(walletEntries).values({ userId: o.user_id, amountPence: back, kind: 'return', orderId, paymentId: o.payment_id, note })
  }
  return back
}
