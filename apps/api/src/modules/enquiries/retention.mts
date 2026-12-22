import { sql } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { afterEnquiry } from './emails.mjs'

// Two steps of the daily job for team training enquiries (Phase 6's Q2 and Q3, built with M5-44: docs/m5-phase9-plan.md §12).

// ---- the email catch-up (Q3) ----------------------------------------------------------------------------------------------------
/** Enquiries made or passed on in the last `days` days: their emails again (afterEnquiry is once-keyed, so only what the email
 *  service refused at the time goes now). Returns how many were looked at. */
export async function catchUpEnquiryEmails(db: typeof Db, days = 2, limit = 300): Promise<number> {
  const rows = await db.execute<{ id: string }>(sql`
    select e.id from public.enquiries e
    where e.created_at > now() - make_interval(days => ${days})
       or exists (select 1 from public.activity_log l where l.action = 'admin.enquiry_passed' and l.target_type = 'enquiry' and l.target_id = e.ref and l.at > now() - make_interval(days => ${days}))
    order by e.created_at limit ${limit}`)
  for (const r of rows) await afterEnquiry(db, r.id)
  return rows.length
}

// ---- the 24-month wipe (Q2) -------------------------------------------------------------------------------------------------------
// An enquiry untouched for 24 months has the person's details wiped: what is needed for the counts stays (its reference, kind, status,
// course, about, provider, people and dates; Performance and Admin count enquiries). The email stays filled in and lower case (the
// checks enquiries_filled and enquiries_email_lower), in a form that marks it wiped, so it is never wiped twice. Our activity log
// never held the details (checked in Phase 6). The privacy policy names the period (the client confirms 24 months). The wipe moves the
// version on (updated_at), so a form opened before it can't save the old note back; a wiped enquiry refuses saves and passing on (list.mts).
export const RETENTION_MONTHS = 24
/** The columns a wiped enquiry gets (pure: retention.test.mts), keyed as the database names them */
export const wipedValues = (ref: string) => ({
  name: 'Removed',
  email: `removed+${ref.toLowerCase()}@invalid.invalid`,
  phone: null,
  company: null,
  location: null,
  preferred_dates: null,
  message: null,
  note: null,
})
/** What a wiped enquiry keeps, for the counts (documentation and the test: none of these is in wipedValues) */
export const KEPT_COLUMNS = ['ref', 'kind', 'status', 'course_id', 'about', 'provider_id', 'people', 'created_at', 'updated_at'] as const
export { isWiped } from './list.mjs'

/** The enquiries due to be wiped (untouched for 24 months, not wiped yet), oldest first. */
export const enquiriesToWipe = (db: typeof Db, limit = 500) => db.execute<{ id: string; ref: string }>(sql`
  select id, ref from public.enquiries where updated_at < now() - make_interval(months => ${RETENTION_MONTHS}) and (email not like 'removed+%' or note is not null)
  order by updated_at, id limit ${limit}`)

/** Wipes each due enquiry's personal details (each in its own short update, never twice), and logs the count only. */
export async function wipeOldEnquiries(db: typeof Db, until?: Date): Promise<{ checked: number; wiped: number }> {
  const rows = await enquiriesToWipe(db)
  let wiped = 0
  for (const r of rows) {
    if (until && Date.now() > until.getTime()) break
    const v = wipedValues(r.ref)
    const done = await db.execute(sql`
      update public.enquiries set name = ${v.name}, email = ${v.email}, phone = null, company = null, location = null, preferred_dates = null, message = null, note = null,
        updated_at = clock_timestamp()
      where id = ${r.id}::uuid and (email not like 'removed+%' or note is not null) returning id`)
    wiped += done.length
  }
  if (wiped) await logActivity(db, { actorUserId: null, actorIdentity: 'system', action: 'enquiry.details_wiped', targetType: 'enquiry', targetId: 'retention', metadata: { count: wiped, months: RETENTION_MONTHS }, ip: null })
  return { checked: rows.length, wiped }
}
