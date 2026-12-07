import type Stripe from 'stripe'

import { sql, walletEntries } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import { DATE_FROM, DATE_STATE, dateProblem, placesBookedOn, type DateState } from '../../lib/bookings.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { requireStripe, stripeMode } from '../../lib/stripe.mjs'
import { ukToday } from '../provider/courses.mjs'
import { markPaid } from './start.mjs'

// Stripe says a payment went through (M4-28, the webhook's payment_intent.succeeded; the brief's rule 8: an order is paid only
// then, never from the browser). In the webhook's own transaction (modules/stripe/webhook.mts: the event is recorded once, with this):
//   - the payment is found by the id we put on Stripe's payment (metadata.payment_id, M4-26); one that isn't ours (anything else on
//     the same Stripe account) is left alone;
//   - what Stripe took must be what we asked for (amount, pounds, test or live), or nothing is booked and it is logged for our team;
//   - paid within its 15-minute hold: markPaid (start.mts: the payment and its orders paid, their ledger lines, the coupon counted
//     once where it took something off, the wallet spend kept, logged). Stripe sending it again changes nothing;
//   - paid AFTER its hold ran out (plan M15): the dates are locked and their places counted again; still free, it is booked as above;
//     taken by someone else meanwhile, or the date can't be sold any more, it is refunded in full at once (Read Training bears
//     Stripe's fee, as nothing is booked); a payment the learner gave up for a new one (cancelled, M4-26) is always refunded, so they
//     are never charged twice. The refund is made here, inside the transaction, with Stripe's once-only key: if Stripe can't be
//     reached everything is undone and Stripe sends the event again, so a refund is never recorded that didn't happen. (The
//     "we've refunded you" email is M4-40, after the commit.)

type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]
type Paying = { id: string; ref: string; status: string; amount_pence: number; held: boolean; intent: string | null; livemode: boolean | null; buyer_user_id: string | null }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const actor = (p: Paying) => ({ actorUserId: p.buyer_user_id, actorIdentity: p.buyer_user_id ? ('student' as const) : ('system' as const) })

export async function paymentSucceeded(tx: Tx, event: Stripe.Event): Promise<void> {
  const intent = event.data.object as Stripe.PaymentIntent
  const paymentId = intent.metadata?.payment_id
  if (!paymentId || !UUID.test(paymentId)) return // not a booking of ours
  const [p] = await tx.execute<Paying>(sql`
    select id, ref, status::text status, amount_pence, coalesce(hold_expires_at > now(), false) held, stripe_payment_intent_id intent, livemode, buyer_user_id
    from public.payments where id = ${paymentId}::uuid for update`)
  if (!p) return
  if (p.status === 'paid' || p.status === 'refunded') return // handled already (a repeat, or a second event for it)

  // what Stripe took must be what we asked for: never booked on a different amount, another payment or the other mode
  const wrong =
    (p.intent && p.intent !== intent.id) || intent.amount_received !== p.amount_pence || intent.currency !== 'gbp' || intent.livemode !== (stripeMode === 'live')
  if (wrong) {
    await logActivity(tx, { ...actor(p), action: 'checkout.payment_mismatch', targetType: 'payment', targetId: p.ref, metadata: { intent: intent.id, pounds: (intent.amount_received / 100).toFixed(2), expected: (p.amount_pence / 100).toFixed(2) } })
    return
  }
  const chargeId = typeof intent.latest_charge === 'string' ? intent.latest_charge : intent.latest_charge?.id ?? null

  // the normal case: paid while its places were held
  if (p.status === 'pending' && p.held) {
    await markPaid(tx, p.id, { chargeId })
    return
  }

  // paid late (M15). A payment the learner gave up for a new one is never booked (they'd pay twice).
  if (p.status === 'cancelled') return refundLate(tx, p, intent, 'replaced')
  // its wallet credit was given back meanwhile: it can't be booked as it was paid
  const [returned] = await tx.execute(sql`select 1 from public.wallet_entries where payment_id = ${p.id}::uuid and kind = 'return' limit 1`)
  if (returned) return refundLate(tx, p, intent, 'wallet_returned')
  // its dates, locked in one order (as the checkout locks them), and their places counted again
  const orders = await tx.execute<{ id: string; cohort_id: string | null; quantity: number }>(sql`select id, cohort_id, quantity from public.orders where payment_id = ${p.id}::uuid`)
  const dates = [...new Set(orders.flatMap((o) => (o.cohort_id ? [o.cohort_id] : [])))].sort()
  if (dates.length) {
    const ids = sql.join(dates.map((id) => sql`${id}::uuid`), sql`, `)
    await tx.execute(sql`select 1 from public.cohorts where id in (${ids}) order by id for update`)
    const states = new Map((await tx.execute<DateState>(sql`select ${DATE_STATE} from ${DATE_FROM} where k.id in (${ids})`)).map((d) => [d.id, d]))
    const taken = await placesBookedOn(tx, dates) // its own orders don't count: their hold has ended
    const today = ukToday()
    for (const id of dates) {
      const d = states.get(id)
      const wanted = orders.filter((o) => o.cohort_id === id).reduce((n, o) => n + o.quantity, 0)
      // a date under way still takes a payment made before it began; one finished, cancelled or no longer on sale doesn't
      if (!d || dateProblem(d, today, { startedOk: true }) || d.capacity - (taken.get(id) ?? 0) < wanted) return refundLate(tx, p, intent, 'places_gone')
    }
  }
  // still room: booked as it was asked for (its hold given back for the moment markPaid needs, then paid)
  await tx.execute(sql`update public.payments set status = 'pending', hold_expires_at = coalesce(hold_expires_at, now()), updated_at = now() where id = ${p.id}::uuid`)
  await tx.execute(sql`update public.orders set status = 'pending', updated_at = now() where payment_id = ${p.id}::uuid and status = 'failed'`)
  await markPaid(tx, p.id, { chargeId })
  await logActivity(tx, { ...actor(p), action: 'checkout.paid_late', targetType: 'payment', targetId: p.ref, metadata: { pounds: (p.amount_pence / 100).toFixed(2) } })
}

// Paid late and not bookable: the whole payment given back (M15). Nothing was booked, so there is nothing in the ledger to undo;
// Stripe keeps its fee, Read Training's cost. Its orders end failed, its wallet credit (if any) is given back.
async function refundLate(tx: Tx, p: Paying, intent: Stripe.PaymentIntent, why: 'replaced' | 'wallet_returned' | 'places_gone') {
  const refund = await requireStripe().refunds.create(
    { payment_intent: intent.id, reason: 'requested_by_customer', metadata: { payment_id: p.id, ref: p.ref, why } },
    { idempotencyKey: `late-refund-${p.id}` },
  )
  await tx.execute(sql`update public.payments set status = 'refunded', hold_expires_at = null, updated_at = now() where id = ${p.id}::uuid`)
  await tx.execute(sql`update public.orders set status = 'failed', updated_at = now() where payment_id = ${p.id}::uuid and status in ('pending', 'failed')`)
  const [spent] = await tx.execute<{ user_id: string; amount: number }>(sql`select user_id, -amount_pence amount from public.wallet_entries where payment_id = ${p.id}::uuid and kind = 'spend'`)
  if (spent) await tx.insert(walletEntries).values({ userId: spent.user_id, amountPence: spent.amount, kind: 'return', paymentId: p.id, note: `Booking ${p.ref} refunded` }).onConflictDoNothing()
  await logActivity(tx, { ...actor(p), action: 'checkout.late_refunded', targetType: 'payment', targetId: p.ref, metadata: { pounds: (p.amount_pence / 100).toFixed(2), why, refund: refund.id } })
}
