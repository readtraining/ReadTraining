import { sql } from '@readtraining/db'

// A date the provider cancelled with bookings on it (M5-41, plan §3.3): the two SQL rules every reader shares (the choice page and the
// 14-day step in checkout/dateChoice.mts, the learner's booking pages, our team's order page). Its own file with no module imports, so
// admin/money.mts and checkout/dateChoice.mts can both read it without a load-order loop.
export const CHOICE_DAYS = 14

/** SQL: the order aliased `o` is waiting for its buyer's choice */
export const waitingOn = (o: string) => {
  const a = sql.raw(o)
  return sql`(${a}.status in ('paid', 'part_refunded') and exists (select 1 from public.cohorts wk where wk.id = ${a}.cohort_id and wk.cancelled_at is not null
    and exists (select 1 from public.activity_log wl where wl.action = 'cohort.cancelled_with_bookings' and wl.target_id = wk.id::text)))`
}
/** SQL: the last UK day to choose, for the order aliased `o` (null when not on a cancelled date): 14 days after the date was cancelled,
 *  or 14 days after a bank dispute on the booking closed in our favour, whichever is later (outside review #3: a dispute that outlasted
 *  the 14 days would otherwise be refunded at once by the nightly step, with no chance to choose) */
export const choiceDeadline = (o: string) =>
  sql.raw(`(select greatest((wk.cancelled_at at time zone 'Europe/London')::date + ${CHOICE_DAYS},
      coalesce((select max((dd.closed_at at time zone 'Europe/London')::date) + ${CHOICE_DAYS} from public.disputes dd
                where dd.order_id = ${o}.id and dd.status = 'won' and dd.closed_at > wk.cancelled_at), (wk.cancelled_at at time zone 'Europe/London')::date + ${CHOICE_DAYS}))
    from public.cohorts wk where wk.id = ${o}.cohort_id and wk.cancelled_at is not null)`)

/** SQL: whether our staff cancelled the date `cohortId` (a SQL expression) working on the provider's dates (its cancel line carries
 *  metadata.staff, lib/activity.mts staffScope): the customer is then told "the date was cancelled", never that the provider did, nor
 *  "their reason" (outside review #4, #15) */
export const cancelledByStaff = (cohortId: string) =>
  sql.raw(`coalesce((select (bl.metadata ? 'staff') from public.activity_log bl where bl.action = 'cohort.cancelled_with_bookings' and bl.target_id = (${cohortId})::text order by bl.id desc limit 1), false)`)

/** SQL: the refund aliased by `refundId` (a SQL expression) was replaced by the offer of a full refund or another date when its date was
 *  cancelled (schedule.mts, refund.replaced_by_date_cancel): shown as replaced, never as withdrawn by the customer (outside review #4, #6) */
export const replacedByDateCancelText = (refundId: string) =>
  `exists (select 1 from public.activity_log rl where rl.action = 'refund.replaced_by_date_cancel' and rl.metadata->>'refund' = (${refundId})::text)`
export const replacedByDateCancel = (refundId: string) => sql.raw(replacedByDateCancelText(refundId))
