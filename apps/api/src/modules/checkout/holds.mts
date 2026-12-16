import { sql, walletEntries } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import type { db } from '../../lib/db.mjs'

// Bookings whose 15-minute hold ran out unpaid (M4-31; the brief's rules 11 and 12, plan W6). Their places are already free: every
// count of a date's places leaves out a hold that has ended (lib/bookings.mts), so nothing here has to run on time. Ending one
// properly, so nothing is left half-open: the booking and its courses are marked failed (never paid) and logged checkout.hold_ended
// (routine: abandoned checkouts are everyday), and any wallet credit it took is given back (W6). Three ways in:
//   1. the daily job (tidy.mts), which cancels the Stripe payment first, or settles one Stripe was paid for but we never heard of;
//   2. Stripe's payment_intent.canceled (paid.mts paymentCanceled): a payment cancelled in Stripe ends its booking the same way;
//   3. a signed-in learner starting a checkout (start.mts): their own ended bookings give their wallet credit back first, so the
//      balance they spend is right.
// A booking ended here and then paid anyway is handled by paid.mts: booked if its places are still free, refunded in full if not
// or if its wallet credit was given back. No email: nobody paid.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** How long after a hold ends before its booking counts as walked away from (a slow bank check still finishes inside it): the daily
 * tidy-up acts on it then, the booking's page stops saying it is confirming, and Pay may end it for its coupon (tidy.mts). */
export const GRACE_MINUTES = 60

/** A booking's wallet credit, given back once (wallet_entries: one return per payment). */
export async function giveWalletBack(tx: Tx, paymentId: string, note: string) {
  const [spent] = await tx.execute<{ user_id: string; amount: number }>(sql`select user_id, -amount_pence amount from public.wallet_entries where payment_id = ${paymentId}::uuid and kind = 'spend'`)
  if (spent) await tx.insert(walletEntries).values({ userId: spent.user_id, amountPence: spent.amount, kind: 'return', paymentId, note }).onConflictDoNothing()
}

/**
 * Ends a pending booking under its row lock: its hold ran out (`hold_ended`: failed, only once the hold has really ended) or its
 * Stripe payment was cancelled in Stripe while it was still held (`stripe_cancelled`: cancelled). Its courses fail, its wallet
 * credit comes back, it is logged. False when it isn't pending any more (paid, or ended already), so it is done once.
 */
export async function endBooking(tx: Tx, paymentId: string, how: 'hold_ended' | 'stripe_cancelled'): Promise<boolean> {
  const [p] = await tx.execute<{ ref: string; status: string; held: boolean }>(sql`
    select ref, status::text status, coalesce(hold_expires_at > now(), false) held from public.payments where id = ${paymentId}::uuid for update`)
  if (!p || p.status !== 'pending' || (how === 'hold_ended' && p.held)) return false
  // a failed booking keeps when its hold ended, as the record; a cancelled one has none (as when a learner replaces an attempt)
  await tx.execute(how === 'hold_ended'
    ? sql`update public.payments set status = 'failed', updated_at = now() where id = ${paymentId}::uuid`
    : sql`update public.payments set status = 'cancelled', hold_expires_at = null, updated_at = now() where id = ${paymentId}::uuid`)
  await tx.execute(sql`update public.orders set status = 'failed', updated_at = now() where payment_id = ${paymentId}::uuid and status = 'pending'`)
  await giveWalletBack(tx, paymentId, how === 'hold_ended' ? `Booking ${p.ref} not paid in time` : `Booking ${p.ref} cancelled`)
  await logActivity(tx, { actorUserId: null, actorIdentity: 'system', action: how === 'hold_ended' ? 'checkout.hold_ended' : 'checkout.stripe_cancelled', targetType: 'payment', targetId: p.ref, metadata: {} })
  return true
}

/** A signed-in learner's own bookings whose hold ended with wallet credit still on them: ended, so the credit is theirs again. */
// `graceMinutes`: only holds that ended longer ago than this (the Wallet page waits the daily tidy-up's hour, so a slow bank check or
// Klarna payment finishing after the 15 minutes still lands, QA; Pay itself frees them at once, as before)
export async function endOwnLapsed(conn: typeof db, userId: string, graceMinutes = 0) {
  const lapsed = await conn.execute<{ id: string }>(sql`
    select p.id from public.payments p
    where p.buyer_user_id = ${userId}::uuid and p.status = 'pending' and p.hold_expires_at <= now() - make_interval(mins => ${graceMinutes})
      and exists (select 1 from public.wallet_entries w where w.payment_id = p.id and w.kind = 'spend')`)
  for (const p of lapsed) await conn.transaction((tx) => endBooking(tx, p.id, 'hold_ended'))
}
