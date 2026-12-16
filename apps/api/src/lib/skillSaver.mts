// Skill Saver on the server (M4-50): the admin's settings, the courses each learner has completed, and their level. The rules
// and the level maths are shared with the website (@readtraining/permissions: skillSaverSettings, levelReached,
// skillSaverStatus); this file reads the database for them. The discount itself is taken off in the checkout quote
// (modules/checkout/quote.mts), never in the browser.
//
// A course counts as completed for a learner when:
//  - its order is paid or only part refunded (not pending, failed, cancelled or fully refunded), and something was paid for it
//    (a £0 booking doesn't count), at no less per place than the admin's minimum (minPence; 0 by default: every paid course);
//  - it has finished: a date's last day has passed and the date wasn't cancelled; a self-paced course 14 days after it was
//    bought (after the cooling-off period; an order with neither a date nor a day is a self-paced place, whatever the course offers
//    today); a booking with no date of its own the day after the day it was for;
//  - the learner attended it: they are a learner on the order (its email is their account's confirmed email, including courses
//    taken before they had an account), never just the buyer; an old booking with no learner names, for one place, counts for
//    its buyer;
//  - the same course twice counts once (a resit isn't a second course): a provider's course on a shared page is that page's
//    course, so the same course with two providers counts once too.
// A level once reached is kept for life: it is stored (skill_saver_levels) when it goes up, and before an admin changes the rules
// everyone's level under the old rules is saved, so a change only ever applies to levels reached from then on.
import { platformSettings, skillSaverLevels, sql } from '@readtraining/db'
import { levelReached, skillSaverSettings, skillSaverStatus, type SkillSaverSettings, type SkillSaverStatus } from '@readtraining/permissions'

import { logActivity } from './activity.mjs'
import type { db as Db } from './db.mjs'

type Writer = typeof Db | Parameters<Parameters<typeof Db.transaction>[0]>[0]

export const SKILL_SAVER_KEY = 'skill_saver'

// In SQL: whether the programme is on (on until an admin turns it off), so a course shows the Skill Saver badge only while it is:
// `(c.skill_saver and ${SAVER_ON})`
export const SAVER_ON = sql`coalesce((select (s.value->>'on')::boolean from public.platform_settings s where s.key = 'skill_saver'), true)`

/** The programme's settings (the admin's, over the defaults) and when they were last changed. */
export async function loadSkillSaver(db: Writer): Promise<SkillSaverSettings & { changedAt: string | null }> {
  const [row] = await db.execute<{ value: unknown; updated_at: string }>(sql`select value, updated_at from ${platformSettings} where key = ${SKILL_SAVER_KEY}`)
  return { ...skillSaverSettings(row?.value), changedAt: row ? new Date(row.updated_at).toISOString() : null }
}

/**
 * The day each learner completed each course (one per course, its latest), by learner: for the learners named, or every learner
 * with a confirmed email when `users` is 'all'. `today` is the UK date; `minPence` the lowest price per place that counts.
 */
export async function completedCourses(db: Writer, users: string[] | 'all', today: string, minPence = 0): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (users !== 'all' && !users.length) return out
  const which = users === 'all' ? sql`true` : sql`id in (${sql.join(users.map((u) => sql`${u}::uuid`), sql`, `)})`
  const rows = await db.execute<{ user_id: string; done_on: string }>(sql`
    with learner as (select id, lower(email) email from auth.users where email_confirmed_at is not null and email is not null and ${which}),
    -- the orders each learner attended: as a learner named on it, or (an old booking with no learner names, for one place) as
    -- its buyer; two direct joins on indexed columns, so saving everyone's level stays quick however many there are
    attended as (
      -- a place on a booking made before an account with that email was closed is the closed account's, never a new one's (QA)
      select l.id user_id, d.order_id from learner l join public.order_delegates d on d.email = l.email join public.orders o on o.id = d.order_id
      where not exists (select 1 from public.account_closure_requests c where c.status = 'done' and lower(c.email) = l.email and o.created_at <= c.closed_at)
      union
      select l.id, o.id from learner l join public.orders o on o.buyer_user_id = l.id
      where o.quantity = 1 and not exists (select 1 from public.order_delegates d where d.order_id = o.id)
    ),
    taken as (
      select a.user_id, coalesce(c.parent_id, o.course_id) course_key,
        case
          when o.cohort_id is not null then (select k.ends_on from public.cohorts k where k.id = o.cohort_id and k.cancelled_at is null and k.ends_on < ${today}::date)
          when o.starts_on is not null then (case when o.starts_on < ${today}::date then o.starts_on end)
          -- a self-paced place 14 days after purchase; a "date to be arranged" booking only once its date has passed (above)
          when o.self_paced then (case when (o.created_at at time zone 'Europe/London')::date + 14 <= ${today}::date then (o.created_at at time zone 'Europe/London')::date + 14 end)
        end done_on
      from attended a
      join public.orders o on o.id = a.order_id
      left join public.courses c on c.id = o.course_id
      -- the places' own price against the discount: first aid is never discounted, so a place free under a coupon doesn't count
      -- because first aid was bought with it (QA FA14-7)
      where o.status in ('paid', 'part_refunded') and o.method <> 'free' and o.unit_pence * o.quantity > o.discount_pence and o.unit_pence >= ${minPence}
    )
    select user_id, max(done_on)::text done_on from taken where done_on is not null group by user_id, course_key`)
  for (const r of rows) out.set(r.user_id, [...(out.get(r.user_id) ?? []), r.done_on])
  return out
}

// raise a learner's stored level to `level` (never lower it); Level 1 isn't stored. True only when this call raised it (a row
// written): two requests at once both see the old level, and only one of them raises it
async function keepLevel(db: Writer, userId: string, level: number): Promise<boolean> {
  if (level < 2) return false
  const rows = await db.execute(sql`
    insert into ${skillSaverLevels} (user_id, level) values (${userId}::uuid, ${level})
    on conflict (user_id) do update set level = excluded.level, reached_at = now() where ${skillSaverLevels.level} < excluded.level
    returning user_id`)
  return rows.length > 0
}

/** A signed-in learner's Skill Saver status under today's settings, keeping a level reached for the first time. */
export async function learnerSkillSaver(db: Writer, userId: string, settings: SkillSaverSettings, today: string): Promise<SkillSaverStatus> {
  const [done, [kept]] = await Promise.all([
    completedCourses(db, [userId], today, settings.minPence),
    db.execute<{ level: number }>(sql`select level from ${skillSaverLevels} where user_id = ${userId}::uuid`),
  ])
  const status = skillSaverStatus(done.get(userId) ?? [], settings, today, kept?.level ?? 1)
  if (status.level > (kept?.level ?? 1)) {
    // a level reached for the first time: kept for life, and written to the activity log with the courses that reached it, once
    // (only by the request whose save raised it). The level and its log line are saved together or not at all (CLAUDE.md's rule:
    // code review #4): its own transaction, or a savepoint inside the caller's (the checkout's quote runs inside one)
    await db.transaction(async (tx) => {
      if (await keepLevel(tx, userId, status.level)) await logActivity(tx, { actorUserId: userId, actorIdentity: 'student', action: 'skill_saver.level_reached', targetType: 'user', targetId: userId, metadata: { level: status.level, from: kept?.level ?? 1, completed: status.completed } })
    })
  }
  return status
}

/** Before the rules change: save every learner's level under the rules in force now, so nobody moves down. */
export async function keepEveryonesLevel(db: Writer, settings: SkillSaverSettings, today: string) {
  const all = await completedCourses(db, 'all', today, settings.minPence)
  const raised = [...all].map(([userId, done]) => ({ userId, level: levelReached(done, settings) })).filter((x) => x.level >= 2)
  // one statement with two array parameters, however many learners (code review #7: one value per learner hit Postgres's 65,535
  // parameter limit at about 32,700 learners on Level 2 or above)
  if (raised.length)
    await db.execute(sql`
      insert into ${skillSaverLevels} (user_id, level)
      select u, l from unnest(${`{${raised.map((x) => x.userId).join(',')}}`}::uuid[], ${`{${raised.map((x) => x.level).join(',')}}`}::int[]) as t(u, l)
      on conflict (user_id) do update set level = excluded.level, reached_at = now() where ${skillSaverLevels.level} < excluded.level`)
  return raised.length
}
