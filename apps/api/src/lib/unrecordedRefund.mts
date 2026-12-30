import { sql, type SQL } from '@readtraining/db'

import type { db as Db } from './db.mjs'

// "A refund made in Stripe's dashboard, not recorded on its booking yet" (M5-16, S3; the impact map row of 19 Dec; Phase 5 M5-25): ONE
// rule, read by Admin › Refunds' Made in Stripe (admin/money.mts) and by the payout hold (admin/payouts.mts DUE and OPEN_CASE), so a
// provider is never paid for a booking refunded in Stripe. The webhook logs one (stripe.refund_unrecorded, per Stripe refund, with its
// payment's BK- reference); it stops counting once our team records it on a booking (a refunds row with its Stripe id) or Stripe says
// it failed (stripe.refund_unrecorded_cleared: no money moved). It is per PAYMENT, so it holds every booking on that payment until
// recorded (a few days at most); providers see a neutral "being checked by ReadTraining".

/** SQL, as a FROM clause: the refunds made in Stripe not recorded yet, as activity_log lines aliased `alias` */
export function unrecordedFrom(alias: string): SQL {
  const a = sql.raw(alias)
  return sql`public.activity_log ${a} where ${a}.action = 'stripe.refund_unrecorded'
    and not exists (select 1 from public.refunds ux where ux.stripe_refund_id = ${a}.target_id)
    and not exists (select 1 from public.activity_log ui where ui.action in ('admin.refund_recorded', 'admin.refund_matched', 'admin.refund_settled_by_stripe', 'admin.refund_unrecorded_closed') and ui.metadata->>'stripe' = ${a}.target_id)
    and not exists (select 1 from public.activity_log uc where uc.action = 'stripe.refund_unrecorded_cleared' and uc.target_id = ${a}.target_id)`
}

/** SQL: the booking whose id is `orderCol` (an SQL expression) is on a payment with a refund made in Stripe not recorded yet */
export function unrecordedOn(orderCol: string): SQL {
  return sql`exists (select 1 from ${unrecordedFrom('ur')} and ur.metadata->>'payment' = (select up.ref from public.orders uo join public.payments up on up.id = uo.payment_id where uo.id = ${sql.raw(orderCol)}))`
}

// ---- our own refunds wait while one is unrecorded (system review S2, 30 Dec) -------------------------------------------------------
// Stripe still holds what is left of the payment, so a refund of ours approved or sent now would give the customer back the same money
// twice. Every decision that gives money back on such a payment is refused (our team's Approve and Cancel, a cancelled date's refund
// chosen by the customer or for them, a move that refunds a difference), the 14-day step skips the booking, and the Stripe send waits as a
// backstop (admin/refundSend.mts). Per payment, so the payment's other bookings wait too, until our team records it (a few days at most).

export type Unrecorded = { stripeRefundId: string; payment: string }
/** The first refund made in Stripe's dashboard not recorded yet on this booking's payment, or null */
export async function unrecordedFor(db: Pick<typeof Db, 'execute'>, orderId: string): Promise<Unrecorded | null> {
  const [u] = await db.execute<{ id: string; payment: string }>(sql`
    select ur.target_id id, ur.metadata->>'payment' payment from ${unrecordedFrom('ur')}
      and ur.metadata->>'payment' = (select up.ref from public.orders uo join public.payments up on up.id = uo.payment_id where uo.id = ${orderId}::uuid)
    order by ur.id limit 1`)
  return u ? { stripeRefundId: u.id, payment: u.payment } : null
}
/** Our team's words */
export const unrecordedWords = (u: Unrecorded) => `A refund made in Stripe’s dashboard on this payment (${u.payment}) isn’t recorded yet. Record it first in Refunds › Made in Stripe.`
/** The customer's words (the user, 30 Dec): never "Stripe" or "recorded" */
export const UNRECORDED_FOR_CUSTOMER = 'We can’t refund this booking online just now. Please contact us, and we’ll sort it out.'
