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
/** SQL: the last UK day to choose, for the order aliased `o` (null when not on a cancelled date) */
export const choiceDeadline = (o: string) =>
  sql.raw(`(select ((wk.cancelled_at at time zone 'Europe/London')::date + ${CHOICE_DAYS}) from public.cohorts wk where wk.id = ${o}.cohort_id and wk.cancelled_at is not null)`)

