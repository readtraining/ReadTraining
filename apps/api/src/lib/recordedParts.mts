import { sql, type SQL } from '@readtraining/db'

// A refund made in Stripe's dashboard, recorded by our team ACROSS its payment's bookings (M1, the user 21 Dec; Phase 5 follow-up): one
// refunds row per booking (part), but only the FIRST part carries Stripe's refund id (refunds.stripe_refund_id is unique, and it is the
// row Stripe's later messages find). The other parts are linked by their admin.refund_recorded log line (metadata.stripe, .refund,
// .part > 1). Those parts are never sent to Stripe themselves (the money already moved in one Stripe refund): the nightly retry and Try
// again skip them while the first part stands, and Stripe's later outcome (succeeded or failed) reaches every part (stripe/refunds.mts).

// S5 (30 Dec): Record settles the whole Stripe refund in one step: approved refunds of ours it paid are matched (admin.refund_matched),
// numbered before the bookings' parts. The first part carries Stripe's id; a matched refund that is a later part is never sent either.
// C7: a customer's open request settled by the same Stripe refund is a part too (the architect's P1: a later settled part, Stripe pending,
// has no Stripe id, so only this keeps it from being sent)
const PART_LINES = `('admin.refund_recorded', 'admin.refund_matched', 'admin.refund_settled_by_stripe')`

/** The rule as plain SQL text (for a field list built as text): the refund row `alias` is a second or later part of a recorded Stripe refund */
export const recordedPartText = (alias: string) =>
  `exists (select 1 from public.activity_log rp where rp.action in ${PART_LINES} and rp.metadata->>'refund' = ${alias}.id::text and coalesce((rp.metadata->>'part')::int, 1) > 1)`
/** SQL: the refund row `alias` is a second or later part of a recorded Stripe refund */
export const recordedPart = (alias: string): SQL => sql.raw(recordedPartText(alias))

/** The other parts' refund rows of a recorded Stripe refund (its first part carries the Stripe id) */
export async function partsOf(db: { execute: (q: SQL) => Promise<unknown> }, stripeRefundId: string): Promise<string[]> {
  const rows = (await db.execute(sql`select distinct l.metadata->>'refund' id from public.activity_log l where l.action in ${sql.raw(PART_LINES)} and l.metadata->>'stripe' = ${stripeRefundId}
    and coalesce((l.metadata->>'part')::int, 1) > 1 and l.metadata->>'refund' is not null`)) as { id: string }[]
  return rows.map((r) => r.id)
}
