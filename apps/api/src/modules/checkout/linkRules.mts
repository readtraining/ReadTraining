import { sql, type SQL } from '@readtraining/db'

import { DATE_FROM, DATE_STATE, dateProblem, dateUnchanged, type DateSeen, type DateState } from '../../lib/bookings.mjs'
import type { db as Db } from '../../lib/db.mjs'

// The few rules every reader of a payment link shares (M5-38, docs/phase-8-build-detail.md), in a module of their own with no other
// checkout imports, so the webhook (paid.mts), the checkout (start.mts), the emails (after.mts) and the pay page all read them the
// same way without importing each other.

type Writer = typeof Db | Parameters<Parameters<typeof Db.transaction>[0]>[0]

/** Refused cards before a link stops taking cards (paid.mts MAX_DECLINES: the same number, checked in linkRules.test.mts). */
export const LINK_MAX_DECLINES = 5

/** A payment whose orders were taken by hand with a payment link (`p` is the payments row's alias or id expression). */
export const isLinkSql = (paymentId: SQL) => sql<boolean>`exists (select 1 from public.orders lo where lo.payment_id = ${paymentId} and lo.method = 'payment_link')`

/** Whether this payment is a payment link's. */
export async function isLink(db: Writer, paymentId: string): Promise<boolean> {
  const [r] = await db.execute<{ link: boolean }>(sql`select ${isLinkSql(sql`${paymentId}::uuid`)} link`)
  return Boolean(r?.link)
}

/**
 * Refused cards on a booking since its link was last resent (a Resend starts the count again, decision 3): every reader counts them
 * this one way (the webhook's five, the emails, the checkout's resume, the pay page). A link's refusals are logged
 * `checkout.link_declined`, a checkout's `checkout.payment_failed`.
 */
export async function declinesSince(db: Writer, ref: string): Promise<number> {
  const [r] = await db.execute<{ n: number }>(sql`
    select count(*)::int n from public.activity_log a
    where a.target_type = 'payment' and a.target_id = ${ref} and a.action in ('checkout.payment_failed', 'checkout.link_declined')
      and a.id > coalesce((select max(b.id) from public.activity_log b where b.target_type = 'payment' and b.target_id = ${ref} and b.action = 'checkout.link_resent'), 0)`)
  return r?.n ?? 0
}

/** How many times a link has been resent (each Resend gives Stripe's next payment its own key). */
export async function resendsOf(db: Writer, ref: string): Promise<number> {
  const [r] = await db.execute<{ n: number }>(sql`select count(*)::int n from public.activity_log where target_type = 'payment' and target_id = ${ref} and action = 'checkout.link_resent'`)
  return r?.n ?? 0
}

export type LinkState = 'open' | 'stopped' | 'blocked' | 'paid' | 'refunded' | 'ended' | 'cancelled' | 'date_cancelled'
/**
 * What a payment link is now (pure: handOrder.test.mts): paid; refunded (a late payment that couldn't be booked); open while its hold
 * runs, unless it can't be paid (`blocked`: decision G) or has stopped taking cards after five refusals (`stopped`, until resent);
 * otherwise ended (its deadline passed, or the sender cancelled it).
 */
export function linkState(p: { status: string; held: boolean }, declines: number, blocked: string | null): LinkState {
  if (p.status === 'paid') return 'paid'
  if (p.status === 'refunded') return 'refunded'
  // cancelled by its sender, or by the date's cancel (payLink.mts stateNow tells the two apart): never "not paid in time" (outside review #8)
  if (p.status === 'cancelled') return 'cancelled'
  if (p.status !== 'pending' || !p.held) return 'ended'
  if (blocked) return 'blocked'
  if (declines >= LINK_MAX_DECLINES) return 'stopped'
  return 'open'
}

// the customer's words for a booking that can no longer be paid for (decision G)
export const BLOCKED_WORDS = {
  cancelled: 'This date has been cancelled.',
  finished: 'This date has already finished.',
  course_closed: 'This course isn’t taking bookings at the moment.',
  bookings_off: 'This date isn’t taking bookings at the moment.',
  option_closed: 'This course isn’t taking bookings this way at the moment.',
  changed: 'The provider has changed this date’s days, times or venue since the booking was made.',
  gone: 'This course is no longer available.',
} as const

/**
 * Why a link's booking can't be paid for now (decision G), or null: a course paused or no longer live, its provider suspended, a date
 * cancelled, finished, taking no bookings or changed since the booking was made (the days, times and venue kept on the order, F2); a
 * self-paced place whose course no longer sells it that way. A date under way is fine (a hand order may book one). Read without locks:
 * Stripe's webhook decides again when the money arrives.
 */
export async function blockedReason(db: Writer, paymentId: string, today: string): Promise<string | null> {
  const rows = await db.execute<DateState & { seen: DateSeen | null; sessions: DateSeen['sessions']; venue_id: string | null }>(sql`
    select ${DATE_STATE}, o2.date_seen seen, k.sessions, k.venue_id from public.orders o2 join (${DATE_FROM}) on k.id = o2.cohort_id
    where o2.payment_id = ${paymentId}::uuid`)
  for (const d of rows) {
    const problem = dateProblem(d, today, { startedOk: true })
    if (problem && problem !== 'started') return BLOCKED_WORDS[problem]
    if (!dateUnchanged(d.seen, { sessions: d.sessions, venueId: d.venue_id })) return BLOCKED_WORDS.changed
  }
  const lost = await db.execute<{ id: string }>(sql`
    select o2.id from public.orders o2 left join public.courses c on c.id = o2.course_id left join public.organisations g on g.id = c.organisation_id
    where o2.payment_id = ${paymentId}::uuid and (
      (o2.cohort_id is null and o2.starts_on is not null) -- its date let go of it
      or (o2.cohort_id is null and (c.id is null or c.status <> 'live' or g.status <> 'active' or not ('self-paced' = any(coalesce(c.methods, '{}'))) or 'self-paced' = any(c.closed_methods))))
    limit 1`)
  return lost.length ? BLOCKED_WORDS.gone : null
}
