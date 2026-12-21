import { sql } from '@readtraining/db'

// One rule for "a refund is still open" (architecture review A9, M5-11): asked for and not yet decided by our team, or accepted by the
// provider and waiting for our team (M5-13, M5-15). An open refund keeps its booking out of payouts, counts against what can still be
// asked for, and stops a second request. Every query and page reads it from here; never a copy of the list.
export const OPEN_REFUND = ['requested', 'accepted'] as const
export const isOpenRefund = (status: string) => (OPEN_REFUND as readonly string[]).includes(status)
/** SQL: the refund row (its table alias, or none) is open */
export const refundIsOpen = (alias = '') => sql.raw(`${alias ? `${alias}.` : ''}status in ('requested', 'accepted')`)

// One rule for "a dispute is open on this order" (J1, the user 21 Dec): by hand or from Stripe. Our team's money buttons and the refund
// send wait while it is (admin/refundSend.mts). chargebackOpen (admin/money.mts) is the narrower rule for a Stripe dispute only, which
// the refund decisions read.
/** SQL: the id of the oldest open dispute on the order whose id is `orderCol` (an SQL expression), or null */
export const openDisputeOf = (orderCol: string) => sql.raw(`(select x.id::text from public.disputes x where x.order_id = ${orderCol} and x.status = 'open' order by x.created_at limit 1)`)
/** SQL: a dispute is open on the order whose id is `orderCol` */
export const disputeOpenOn = (orderCol: string) => sql.raw(`exists (select 1 from public.disputes x where x.order_id = ${orderCol} and x.status = 'open')`)
