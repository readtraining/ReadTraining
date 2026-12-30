import { sql } from '@readtraining/db'
import type { SQL } from '@readtraining/db'

import type { db as Db } from './db.mjs'

type Writer = typeof Db | Parameters<Parameters<typeof Db.transaction>[0]>[0]

// A date's bookings, in one place. An order belongs to one date (orders.cohort_id, migration 0055), so every count of a date's
// places, and whether it can be deleted, moved or retimed, reads that link: never the course and start day, which two dates of a
// course can share (two venues on one day) and which an edit can change.

/** The orders that take a date's places: paid and part refunded (a refunded or cancelled order has given its places back), and a
 *  checkout still being paid while its payment's 15-minute hold runs (plan B4–B5, the brief's rule 11: a held place counts as
 *  taken, and an expired hold frees itself with no tidy-up needed). `o` is the orders alias. */
const takesPlaces = sql`(o.status in ('paid', 'part_refunded') or (o.status = 'pending' and exists (select 1 from public.payments p where p.id = o.payment_id and p.hold_expires_at > now())))`

/** Places booked on a date, as SQL (held places included): `cohortId` is a column (cohorts.id in a list) or a value. */
export const placesBookedSql = (cohortId: SQL | string) =>
  sql<number>`(select coalesce(sum(o.quantity), 0)::int from public.orders o where o.cohort_id = ${cohortId} and ${takesPlaces})`

/** Places booked on a date: what its places can't go below, and what makes its days, times and venue fixed. */
export async function placesBooked(db: Writer, cohortId: string): Promise<number> {
  const [r] = await db.execute<{ n: number }>(sql`select ${placesBookedSql(cohortId)} n`)
  return r?.n ?? 0
}

/** Places booked on several dates at once (cohort id → places booked). Read it in its own query, after any row lock: a count
 *  in the same statement as `for update` reads the database as it was before the lock was waited for. */
export async function placesBookedOn(db: Writer, cohortIds: string[]): Promise<Map<string, number>> {
  const ids = [...new Set(cohortIds)]
  if (!ids.length) return new Map()
  const rows = await db.execute<{ id: string; n: number }>(sql`
    select k.id, ${placesBookedSql(sql`k.id`)} n from public.cohorts k where k.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`)
  return new Map(rows.map((r) => [r.id, r.n]))
}

/** Places held on dates by checkouts still being paid (cohort id → { held, own }): `own` is what the asker's own attempt holds,
 *  named by the SHA-256 of its key (`ownKeyHash`; the key itself never leaves the browser: it can resume or replace the attempt),
 *  so a buyer whose card was just declined isn't shown their own hold as someone else's (M4-32). */
// `link`: how many of the held places wait on a payment link (M5-38), held until it is paid or ends rather than for 15 minutes
export async function placesHeldOn(db: Writer, cohortIds: string[], ownKeyHash: string | null = null): Promise<Map<string, { held: number; own: number; link: number }>> {
  const ids = [...new Set(cohortIds)]
  if (!ids.length) return new Map()
  const rows = await db.execute<{ id: string; held: number; own: number; link: number }>(sql`
    select o.cohort_id id, sum(o.quantity)::int held,
           coalesce(sum(o.quantity) filter (where encode(sha256(convert_to(p.idempotency_key, 'UTF8')), 'hex') = ${ownKeyHash}), 0)::int own,
           coalesce(sum(o.quantity) filter (where o.method = 'payment_link'), 0)::int link
    from public.orders o join public.payments p on p.id = o.payment_id
    where o.cohort_id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}) and o.status = 'pending' and p.hold_expires_at > now()
    group by o.cohort_id`)
  return new Map(rows.map((r) => [r.id, { held: r.held, own: r.own, link: r.link }]))
}

// ---- whether a date can be sold: one set of rules for every way of booking -------------------------------------------------------
// Staff bookings (admin.orders.bookingDates / book, modules/admin/money.mts) and learners' checkout (checkout.quote, and
// the checkout under the date's lock, M4-26) read a date the same way and ask dateProblem; each words the answer for its reader.
// Places are checked by the caller, against everything it books on the date at once.

/** What dateProblem reads of a date. `k` is the cohorts alias, `c` its course, `o` the course's provider (joins: DATE_FROM). */
export const DATE_STATE = sql`k.id, k.course_id, k.method, k.starts_on::text starts_on, k.ends_on::text ends_on, k.capacity, k.bookable,
  k.cancelled_at is not null cancelled, k.method = any(c.closed_methods) closed,
  (c.kind = 'provider' and c.status = 'live' and o.status = 'active') course_open,
  (select name from public.delivery_methods where slug = k.method) method_name`
export const DATE_FROM = sql`public.cohorts k join public.courses c on c.id = k.course_id join public.organisations o on o.id = c.organisation_id`
export type DateState = {
  id: string
  course_id: number
  method: string
  starts_on: string
  ends_on: string
  capacity: number
  bookable: boolean
  cancelled: boolean
  closed: boolean
  course_open: boolean
  method_name: string | null
}

/** Why a date can't be sold, or null (places apart):
 *  - `cancelled`, `finished` (its last day has gone, UK time);
 *  - `started`: its first day has come. Learners book only dates still to start, as the course page lists them; staff may book a
 *    place on a date under way (`startedOk`);
 *  - `course_closed`: its course isn't live, or its provider isn't active;
 *  - `bookings_off`: the provider turned bookings off for it; `option_closed`: its learning option has stopped taking bookings on
 *    the course (courses.closed_methods). */
export type DateProblem = 'cancelled' | 'finished' | 'started' | 'course_closed' | 'bookings_off' | 'option_closed'
export function dateProblem(d: DateState, today: string, { startedOk = false } = {}): DateProblem | null {
  if (d.cancelled) return 'cancelled'
  if (d.ends_on < today) return 'finished'
  if (!startedOk && d.starts_on <= today) return 'started'
  if (!d.course_open) return 'course_closed'
  if (!d.bookable) return 'bookings_off'
  if (d.closed) return 'option_closed'
  return null
}

/** An order that never went through (`o`, or the alias given to deadOrderOf, is the orders table): its payment failed, or its checkout was left pending until the
 *  payment's place hold ran out. It books nothing, so it never keeps a date or a course from being deleted or moved. */
export const deadOrderOf = (orders: 'o' | 'r') => sql.raw(`(${orders}.status = 'failed' or (${orders}.status = 'pending' and coalesce((select p.hold_expires_at from public.payments p where p.id = ${orders}.payment_id), '-infinity') <= now()))`)
export const deadOrder = deadOrderOf('o')

/** Whether any order was made on a date, refunded or not (an abandoned or failed checkout doesn't count): such a date is the
 *  record of what was bought, so it is never deleted (the database refuses it too: orders.cohort_id restricts) or moved to
 *  another course. */
export async function hasOrders(db: Writer, cohortId: string): Promise<boolean> {
  const [r] = await db.execute<{ any: boolean }>(sql`select exists (select 1 from public.orders o where o.cohort_id = ${cohortId}::uuid and not ${deadOrder}) "any"`)
  return Boolean(r?.any)
}

/** Before a date is deleted: its dead orders let go of it (kept, with no date), so orders.cohort_id's restrict doesn't refuse
 *  the delete. They stay on record with their payment, and a payment that succeeds after its hold ran out still finds its
 *  order to refund. Call it under the date's lock, after hasOrders. */
export async function unlinkDeadOrders(db: Writer, cohortId: string): Promise<void> {
  await db.execute(sql`update public.orders o set cohort_id = null, updated_at = now() where o.cohort_id = ${cohortId}::uuid and ${deadOrder}`)
}

/** Before a course is deleted (its dates go with it): the dead orders on its dates let go of them, as unlinkDeadOrders does for
 *  one date. They stay on record with the course's number and title. Call it under the course's lock, after deleteBlock. */
export async function unlinkCourseDeadOrders(db: Writer, courseId: number): Promise<void> {
  await db.execute(sql`update public.orders o set cohort_id = null, updated_at = now()
    where o.cohort_id in (select k.id from public.cohorts k where k.course_id = ${courseId}) and ${deadOrder}`)
}

/** A date's sessions, in order: the same days and times as another list (the provider's edit, and a late payment, F2). */
type SessionTimes = { date: string; end: string; from: string; to: string }
export const sameSessions = (a: SessionTimes[], b: SessionTimes[]) => a.map((x) => `${x.date}|${x.end}|${x.from}|${x.to}`).join() === b.map((x) => `${x.date}|${x.end}|${x.from}|${x.to}`).join()
/** A date's days, times and venue as a buyer saw them at Pay (orders.date_seen, F2). */
export type DateSeen = { sessions: SessionTimes[]; venueId: string | null }
/** Whether a date still has the days, times and venue a buyer saw at Pay (pure: bookings.test.mts). An order made before they were
 *  kept (null) isn't checked. */
export const dateUnchanged = (seen: DateSeen | null, now: DateSeen) => !seen || (sameSessions(seen.sessions, now.sessions) && (seen.venueId ?? null) === (now.venueId ?? null))

/**
 * One person once per date (QA FT-2, plan H): the first of these learners already on their date, paid (online or by our team) or with
 * a place still being paid for, with that booking's reference and whose it is. Read under the dates' locks, so two bookings at the same
 * moment can't both pass. Used by the checkout (start.mts) and our team's booking (admin/money.mts book).
 */
export async function learnerOnDate(db: Writer, pairs: { cohort: string; email: string }[]): Promise<{ email: string; ref: string; held: boolean; buyerEmail: string; buyerUserId: string | null } | null> {
  if (!pairs.length) return null
  const [taken] = await db.execute<{ email: string; ref: string; held: boolean; buyer_email: string; buyer_user_id: string | null }>(sql`
    select d.email, coalesce(p.ref, o.ref) ref, (o.status = 'pending') held, lower(o.buyer_email) buyer_email, o.buyer_user_id
    from public.order_delegates d join public.orders o on o.id = d.order_id left join public.payments p on p.id = o.payment_id
    where (o.cohort_id, d.email) in (${sql.join(pairs.map((x) => sql`(${x.cohort}::uuid, ${x.email})`), sql`, `)})
      and (o.status in ('paid', 'part_refunded') or (o.status = 'pending' and p.hold_expires_at > now()))
    limit 1`)
  return taken ? { email: taken.email, ref: taken.ref, held: taken.held, buyerEmail: taken.buyer_email, buyerUserId: taken.buyer_user_id } : null
}

/**
 * What holds the places on a date (M5-41, plan §3.1, item 11): the paid places, a payment link of our team's or the provider's
 * waiting to be paid (with when the last one ends), a checkout being paid right now (when its hold ends), and whether a waiting link
 * also covers other dates (a date's cancel can't end such a link without failing its other lines, I-H2). Read under the date's lock,
 * which every booking takes. schedule.mts heldWords turns it into the reason and the next step for each reader.
 */
export type Held = { paid: number; ours: boolean; theirs: boolean; until: string | null; payingUntil: string | null; spanning: boolean }
export async function heldOn(db: Writer, cohortId: string): Promise<Held> {
  const [h] = await db.execute<{ paid: number; ours: boolean; theirs: boolean; until: string | null; paying_until: string | null; spanning: boolean }>(sql`
    select coalesce(sum(o.quantity) filter (where o.status in ('paid', 'part_refunded')), 0)::int paid,
      coalesce(bool_or(o.status = 'pending' and o.method = 'payment_link' and o.channel = 'staff' and p.hold_expires_at > now()), false) ours,
      coalesce(bool_or(o.status = 'pending' and o.method = 'payment_link' and o.channel = 'provider' and p.hold_expires_at > now()), false) theirs,
      max(p.hold_expires_at) filter (where o.status = 'pending' and o.method = 'payment_link' and p.hold_expires_at > now()) until,
      max(p.hold_expires_at) filter (where o.status = 'pending' and o.method <> 'payment_link' and p.hold_expires_at > now()) paying_until,
      coalesce(bool_or(o.status = 'pending' and o.method = 'payment_link' and p.hold_expires_at > now()
        and exists (select 1 from public.orders x where x.payment_id = o.payment_id and x.cohort_id is distinct from o.cohort_id)), false) spanning
    from public.orders o left join public.payments p on p.id = o.payment_id where o.cohort_id = ${cohortId}::uuid`)
  return { paid: h.paid, ours: h.ours, theirs: h.theirs, until: h.until, payingUntil: h.paying_until, spanning: h.spanning }
}
