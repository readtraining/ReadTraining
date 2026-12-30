import { sql } from '@readtraining/db'

import type { db as Db } from '../../lib/db.mjs'
import { ukToday } from '../provider/courses.mjs'
import { sendCourseReminder } from './emails.mjs'

// The course reminder (M5-44, D6: two days before the first session, by the daily job, once per learner per date). A date starting
// within the next two UK days, not cancelled; a missed night catches up the next day, never once the course has started. Only paid or
// part-refunded orders with learners and the joining tick on (a booking waiting for its choice is on a cancelled date, so it's left out,
// as are self-paced places and dates still to be arranged, which have no date). The emails are once-keyed (emails.mts sendCourseReminder).
export const REMIND_DAYS = 2

/** The orders with a learner still to be reminded, soonest first. */
export const remindersDue = (db: typeof Db, limit = 500) => {
  const today = ukToday()
  return db.execute<{ order_id: string; payment_id: string | null; cohort_id: string; ref: string; starts_on: string }>(sql`
    select o.id order_id, o.payment_id, o.cohort_id, o.ref, k.starts_on::text starts_on from public.orders o join public.cohorts k on k.id = o.cohort_id
    where o.status in ('paid', 'part_refunded') and o.send_joining and k.cancelled_at is null
      and k.starts_on > ${today}::date and k.starts_on <= ${today}::date + ${REMIND_DAYS}::int
      and exists (select 1 from public.order_delegates d where d.order_id = o.id and not exists (
        select 1 from public.activity_log l where l.action = 'email.course_reminder_sent' and l.metadata->>'to' = d.id::text || ':' || o.cohort_id::text))
    order by k.starts_on, o.created_at, o.id limit ${limit}`)
}

/** Sends each due reminder (each learner once per date). */
export async function courseReminders(db: typeof Db, until?: Date): Promise<{ checked: number; sent: number }> {
  const rows = await remindersDue(db)
  let sent = 0
  for (const r of rows) {
    if (until && Date.now() > until.getTime()) break
    sent += await sendCourseReminder(db, r)
  }
  return { checked: rows.length, sent }
}
