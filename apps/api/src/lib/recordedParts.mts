import { sql, type SQL } from '@readtraining/db'

// A refund made in Stripe's dashboard, recorded by our team ACROSS its payment's bookings (M1, the user 21 Dec; Phase 5 follow-up): one
// refunds row per booking (part), but only the FIRST part carries Stripe's refund id (refunds.stripe_refund_id is unique, and it is the
// row Stripe's later messages find). The other parts are linked by their admin.refund_recorded log line (metadata.stripe, .refund,
// .part > 1). Those parts are never sent to Stripe themselves (the money already moved in one Stripe refund): the nightly retry and Try
// again skip them while the first part stands, and Stripe's later outcome (succeeded or failed) reaches every part (stripe/refunds.mts).

/** The rule as plain SQL text (for a field list built as text): the refund row `alias` is a second or later part of a recorded Stripe refund */
export const recordedPartText = (alias: string) =>
  `exists (select 1 from public.activity_log rp where rp.action = 'admin.refund_recorded' and rp.metadata->>'refund' = ${alias}.id::text and coalesce((rp.metadata->>'part')::int, 1) > 1)`
/** SQL: the refund row `alias` is a second or later part of a recorded Stripe refund */
export const recordedPart = (alias: string): SQL => sql.raw(recordedPartText(alias))

/** The other parts' refund rows of a recorded Stripe refund (its first part carries the Stripe id) */
export async function partsOf(db: { execute: (q: SQL) => Promise<unknown> }, stripeRefundId: string): Promise<string[]> {
  const rows = (await db.execute(sql`select distinct l.metadata->>'refund' id from public.activity_log l where l.action = 'admin.refund_recorded' and l.metadata->>'stripe' = ${stripeRefundId}
    and coalesce((l.metadata->>'part')::int, 1) > 1 and l.metadata->>'refund' is not null`)) as { id: string }[]
  return rows.map((r) => r.id)
}
