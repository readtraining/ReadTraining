import { sql, type SQL } from '@readtraining/db'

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
    and not exists (select 1 from public.activity_log ui where ui.action = 'admin.refund_recorded' and ui.metadata->>'stripe' = ${a}.target_id)
    and not exists (select 1 from public.activity_log uc where uc.action = 'stripe.refund_unrecorded_cleared' and uc.target_id = ${a}.target_id)`
}

/** SQL: the booking whose id is `orderCol` (an SQL expression) is on a payment with a refund made in Stripe not recorded yet */
export function unrecordedOn(orderCol: string): SQL {
  return sql`exists (select 1 from ${unrecordedFrom('ur')} and ur.metadata->>'payment' = (select up.ref from public.orders uo join public.payments up on up.id = uo.payment_id where uo.id = ${sql.raw(orderCol)}))`
}
