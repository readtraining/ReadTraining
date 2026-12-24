import { sql } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { addNotice, providerRecipients } from '../../lib/notifications.mjs'
import { notifyAdmins } from '../../lib/notify.mjs'
import { bankHolidays, previousWorkingDay, workingDay, workingDaysOver } from '../../lib/workingDays.mjs'
import { ukToday } from '../provider/courses.mjs'
import { answerByOf, sendByOf } from './refundDecision.mjs'
import { mail, once } from './refundEmails.mjs'

// Overdue refund requests (M5-18; D2's 3 working days; Q1, Q2 the user, 19 Dec): the daily job's `refundsOverdue` step.
//   - a learner's request still waiting for its provider: a reminder (refund-due-soon, and a bell) on the working day before its
//     answer-by day, or on the day itself when the email couldn't go the day before, worded "by {answerBy}" so it's true either night;
//   - once its answer-by day has passed: an overdue notice (refund-overdue, and a bell). Neither to a suspended provider (it can't
//     decide; our team decides those at once, C1). No amount in either (H1);
//   - our refund admins: ONE summary a day (admin-refunds-overdue), only when something is overdue (a learner's request past its
//     answer-by day, one the provider accepted that we haven't decided 3 working days after, or a refund approved to go back by bank
//     transfer that we haven't marked sent 5 working days after: sendByOf, the user 24 Dec).
// It reads dates and states at run time, never a stored flag: a request answered meanwhile drops out, and a missed night is caught up
// by the next. Each email and its bell go once (logged with the refund, or the UK day for the summary, under a lock). With no bank
// holiday list (gov.uk unreachable, nothing kept), nothing goes that night: Christmas or Easter would count as working days.

type Conn = typeof Db
type Waiting = { id: string; ref: string; provider_id: string; provider: string; course: string; suspended: boolean; asked_day: string; refund_email: string | null; owner_email: string | null; owner_first: string | null }
const LIMIT = 300
const dayWords = (ymd: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${ymd}T12:00:00Z`))

/** What the step would do today, without doing it (the daily:job script without --confirm, and the step itself). */
// `h`: the bank holiday list, gov.uk's (kept a day) unless a test hands one in
type Holidays = { days: Set<string>; known: boolean }
export async function overdueToday(conn: Conn, today = ukToday(), given?: Holidays) {
  const h = given ?? (await bankHolidays())
  const waiting = await conn.execute<Waiting>(sql`
    select r.id, o.ref, o.provider_id, g.name provider, o.course_title course, g.status = 'suspended' suspended, (r.created_at at time zone 'Europe/London')::date::text asked_day,
      g.refund_email,
      (select u.email from public.organisation_members m join auth.users u on u.id = m.user_id where m.organisation_id = g.id and m.role = 'owner' and m.status = 'active' limit 1) owner_email,
      (select p.first_name from public.organisation_members m join public.profiles p on p.id = m.user_id where m.organisation_id = g.id and m.role = 'owner' and m.status = 'active' limit 1) owner_first
    from public.refunds r join public.orders o on o.id = r.order_id join public.organisations g on g.id = o.provider_id
    where r.kind = 'refund' and r.asked_by = 'learner' and r.status = 'requested' order by r.created_at limit ${LIMIT}`)
  const accepted = await conn.execute<{ id: string; ref: string; decided_day: string }>(sql`
    select r.id, o.ref, (r.provider_decided_at at time zone 'Europe/London')::date::text decided_day
    from public.refunds r join public.orders o on o.id = r.order_id
    where r.kind = 'refund' and r.asked_by = 'learner' and r.status = 'accepted' and r.provider_decided_at is not null order by r.provider_decided_at limit ${LIMIT}`)
  // refunds and cancellations approved to go back by bank transfer, not marked sent yet (Admin › Refunds › Refunding)
  const toSend = await conn.execute<{ ref: string; approved_day: string }>(sql`
    select o.ref, (r.decided_at at time zone 'Europe/London')::date::text approved_day
    from public.refunds r join public.orders o on o.id = r.order_id
    where r.status = 'approved' and r.back_via = 'bank' and r.decided_at is not null order by r.decided_at limit ${LIMIT}`)
  const remind: (Waiting & { answerBy: string })[] = []
  const late: (Waiting & { answerBy: string })[] = []
  const overdue: { ref: string; due: string }[] = []
  for (const w of waiting) {
    const answerBy = answerByOf(w.asked_day, h.days)
    if (answerBy < today) {
      overdue.push({ ref: w.ref, due: answerBy })
      if (!w.suspended) late.push({ ...w, answerBy })
    } else if (!w.suspended && today >= previousWorkingDay(answerBy, h.days)) {
      remind.push({ ...w, answerBy })
    }
  }
  for (const a of accepted) {
    const ours = answerByOf(a.decided_day, h.days)
    if (ours < today) overdue.push({ ref: a.ref, due: ours })
  }
  for (const s of toSend) {
    const sendBy = sendByOf(s.approved_day, h.days)
    if (sendBy < today) overdue.push({ ref: s.ref, due: sendBy })
  }
  overdue.sort((x, y) => x.due.localeCompare(y.due))
  return { known: h.known, holidays: h.days, remind, late, overdue }
}

const previousDay = (day: string) => new Date(Date.parse(`${day}T12:00:00Z`) - 86400000).toISOString().slice(0, 10)

/** The daily step: the reminders, the overdue notices and our team's summary, each once. */
export async function refundsOverdue(conn: Conn, today = ukToday(), given?: Holidays) {
  const t = await overdueToday(conn, today, given)
  if (!t.known) {
    // routine the first night; Important from the second night in a row, so nobody misses that the reminders have stopped
    const [again] = await conn.execute(sql`select 1 from public.activity_log where action in ('refund.overdue_skipped', 'refund.overdue_skipped_again') and target_type = 'day' and target_id = ${previousDay(today)} limit 1`)
    await logActivity(conn, { actorUserId: null, actorIdentity: 'system', action: again ? 'refund.overdue_skipped_again' : 'refund.overdue_skipped', targetType: 'day', targetId: today, metadata: { why: 'no bank holiday list' }, ip: null })
    return { skipped: true, reminders: 0, notices: 0, summary: false }
  }
  // reminders, notices and our team's summary go on working days only; the next working day sends them (each is keyed, so none doubles)
  if (workingDay(today, t.holidays) !== today) return { skipped: true, reminders: 0, notices: 0, summary: false }
  let reminders = 0
  let notices = 0
  const notify = async (w: Waiting & { answerBy: string }, template: 'refund-due-soon' | 'refund-overdue', what: string, title: string) => {
    const to = w.refund_email || w.owner_email
    const vars = { firstName: w.refund_email ? '' : w.owner_first ?? '', provider: w.provider, reference: w.ref, course: w.course, answerBy: dayWords(w.answerBy) }
    return once(conn, w, template, what, to, async (tx) => {
      const sent = await mail(conn, template, vars, to!)()
      // the provider's refund roles get a bell with it, kept only when the email went (both, or neither, for the next night)
      if (sent) await addNotice(tx, await providerRecipients(tx, w.provider_id, 'provider.refunds.decide'), { kind: 'provider.refund', title, link: `/provider/requests?ref=${encodeURIComponent(w.ref)}` })
      return sent
    })
  }
  for (const w of t.remind) if (await notify(w, 'refund-due-soon', 'due_soon', `${w.provider}: refund request on ${w.ref} to answer by ${dayWords(w.answerBy)}`)) reminders++
  for (const w of t.late) if (await notify(w, 'refund-overdue', 'overdue', `${w.provider}: refund request on ${w.ref} is past its answer-by day`)) notices++
  // our team's one summary a day, only when something is overdue
  let summary = false
  if (t.overdue.length) {
    await conn.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`email.admin_refunds_overdue_sent:${today}`}))`)
      const [had] = await tx.execute(sql`select 1 from public.activity_log where action = 'email.admin_refunds_overdue_sent' and target_type = 'day' and target_id = ${today} limit 1`)
      if (had) return
      const oldest = t.overdue[0]
      const days = workingDaysOver(oldest.due, today, t.holidays)
      const n = t.overdue.length
      summary = (await notifyAdmins(conn, 'refunds', 'admin-refunds-overdue', {
        count: n === 1 ? '1 refund is' : `${n} refunds are`, oldest: oldest.ref, days: days === 1 ? '1 working day' : `${days} working days`,
      }, { action: 'email.admin_refunds_overdue_sent', organisationId: null, targetType: 'day', targetId: today }, null)) > 0
    })
  }
  return { skipped: false, reminders, notices, summary }
}
