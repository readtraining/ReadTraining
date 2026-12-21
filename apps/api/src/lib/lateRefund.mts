import { sql } from '@readtraining/db'

// One rule for "a late or stray payment's refund that Stripe failed is still owed" (OR-4, Q1, the user 21 Dec): its
// checkout.late_refund_failed line, with no admin.late_refund_paid_another_way line for the same Stripe refund. Admin › Refunds ›
// Failed lists these and the Dashboard counts them (admin/money.mts); the booking's page says "Refund in progress" (checkout/booking.mts).

/** SQL, as a FROM clause: the owed lines, aliased `f` */
export const LATE_OWED = sql`public.activity_log f where f.action = 'checkout.late_refund_failed' and f.metadata->>'stripe' is not null
  and not exists (select 1 from public.activity_log s where s.action = 'admin.late_refund_paid_another_way' and s.metadata->>'stripe' = f.metadata->>'stripe')`

/** SQL: the booking's own refund is owed for the payment aliased `p` (a stray second payment's isn't the booking's) */
export const LATE_REFUND_OWED_SQL = sql<boolean>`exists (select 1 from ${LATE_OWED} and f.target_type = 'payment' and f.target_id = p.ref and coalesce(f.metadata->>'why', '') <> 'other_payment')`
