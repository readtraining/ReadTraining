import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import { choicePath } from '../checkout/dateChoice.mjs'
import { waitingOn } from '../../lib/cancelledDate.mjs'

import { sql } from '@readtraining/db'

import type { db as Db } from '../../lib/db.mjs'
type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]
import { vatIn } from '../../lib/money.mjs'
import { ukToday } from '../provider/courses.mjs'
import { extrasOf } from '../../lib/extras.mjs'
import { createTRPCRouter, limit, protectedProcedure } from '../../trpc/trpc.mjs'
import { logActivity } from '../../lib/activity.mjs'
import { addNotice, providerRecipients } from '../../lib/notifications.mjs'
import { refundIsOpen, disputeOpenOn } from '../../lib/refundOpen.mjs'
import { lockOrder, moneySums } from '../admin/money.mjs'
import { REFUND_REFUSED, refundStanding, type RefundFacts, type RefundWhy } from './refundStanding.mjs'
import { takeOutOfPayouts } from '../admin/payouts.mjs'
import { afterRefundChange } from '../admin/refundEmails.mjs'
import { REFUND_WHY_SQL, refundWhy } from '../checkout/after.mjs'
import { FAILED_REASONS } from '../checkout/emails.mjs'

// The learner's own bookings (M4-41 My Learning, M4-42 Purchase history and the receipt, plan A8 and R1). Read only: every figure
// is what the checkout (M4-26) or a staff booking saved on the order, never worked out again.
//
// Whose a booking is (plan B2): an order is the signed-in person's when they bought it (`buyer_user_id`), when it was bought without
// signing in with the email their account has proved it owns (a confirmed email), or when they are one of its learners (that same
// confirmed email in `order_delegates`). An email typed somewhere never makes a booking anyone's: only a confirmed one does.
// - The buyer sees everything: every learner, what was paid and how, the receipt.
// - A learner who didn't buy it sees their own place only: the course, its days, where, the joining link. Never the price, the
//   buyer's details or the other learners.
// Pending (still being paid) and failed checkouts are never shown: nothing was booked. My Learning shows paid and part-refunded
// places; Purchase history also shows refunded and cancelled ones, with what was given back.

type Reader = Pick<typeof Db, 'execute'>

const SHOWN = sql.raw(`('paid', 'part_refunded', 'refunded', 'cancelled')`)
// to the buyer, also a payment made after its hold ended with its places gone and refunded in full at once (plan M15): its orders
// are `failed`, but their money left the card and came back, so it shows as "Refunded, not booked" (AR-7, decided 10 Dec)
const BUYER_SEES = sql`(o.status in ${SHOWN} or (o.status = 'failed' and p.status = 'refunded'))`
const lateRefunded = (rows: MoneyRow[]) => rows.every((r) => r.status === 'failed' && r.payment_status === 'refunded')
const LEARNING = sql.raw(`('paid', 'part_refunded')`)
// Purchase history's bookings a page (as Notifications')
const PURCHASES_PAGE = 10
// a self-paced course stays under Upcoming for a year from the day it was bought (we don't run the learning platform, so we can't
// know when it is finished)
const SELF_PACED_DAYS = 365

/** The signed-in person's email in small letters, only once they have confirmed it (null otherwise). */
async function confirmedEmail(db: Reader, userId: string): Promise<string | null> {
  const [row] = await db.execute<{ email: string | null }>(sql`
    select lower(email) email from auth.users where id = ${userId}::uuid and email_confirmed_at is not null and email is not null`)
  return row?.email ?? null
}

// The orders this person may see, with `bought` (they are its buyer) and `attends` (they are one of its learners, or the buyer of an
// old one-place booking with no learner names, as Skill Saver counts it: lib/skillSaver.mts completedCourses).
// An order matched by email (a guest's booking, or a place on someone's booking) made before an account with that email was closed
// belongs to that closed account, never to a new one with the same address (UK GDPR; QA: a reused email saw the old bookings)
export const beforeClosure = (email: unknown, at: unknown) => sql`exists (select 1 from public.account_closure_requests c
  where c.status = 'done' and lower(c.email) = ${email} and ${at} <= c.closed_at)`
const whose = (userId: string, email: string | null) => sql`
  mine as (
    select o.id order_id, true bought from public.orders o where o.buyer_user_id = ${userId}::uuid
    union all
    select o.id, true from public.orders o where o.buyer_user_id is null and ${email}::text is not null and lower(o.buyer_email) = ${email}::text
      and not ${beforeClosure(sql`${email}::text`, sql`o.created_at`)}
    union all
    select d.order_id, false from public.order_delegates d join public.orders o on o.id = d.order_id
    where ${email}::text is not null and d.email = ${email}::text and not ${beforeClosure(sql`${email}::text`, sql`o.created_at`)}
  ),
  who as (
    select m.order_id, bool_or(m.bought) bought,
      bool_or(not m.bought) or bool_or(m.bought and o.quantity = 1 and not exists (select 1 from public.order_delegates d where d.order_id = m.order_id)) attends
    from mine m join public.orders o on o.id = m.order_id group by m.order_id
  )`

type Session = { date: string; end: string; from: string; to: string }
// `firstAid`: the learner's first aid as the booking page shows it (decided 15 Dec 2026): 'booked' (bought with the booking),
// 'refunded' (bought, then refunded on its own), 'have' (a valid certificate), 'need' (still needs one; the provider sells none), or
// null when the course doesn't ask (not an SIA classroom course, or a package that includes first aid)
export type FirstAidState = 'booked' | 'refunded' | 'have' | 'need' | null
type Learner = { firstName: string; lastName: string; email: string; firstAid: FirstAidState }

// One booked course (an order) with its date as it stands now: the date's days, times, venue or joining link are the provider's
// (a date with paid places keeps its days, times and venue: provider.cohorts.update refuses a change).
type PlaceRow = {
  id: string
  ref: string
  payment_ref: string | null
  course_id: number
  course_title: string
  package_name: string | null; package_includes: { id: number; name: string; dated: boolean }[] | null
  quantity: number
  status: string
  created_at: string
  order_starts_on: string | null
  provider: string
  provider_slug: string | null
  method: string | null
  method_name: string | null
  sessions: Session[] | null
  starts_on: string | null
  ends_on: string | null
  join_url: string | null
  details: string | null
  date_cancelled: boolean
  venue_name: string | null
  venue_street: string | null
  venue_city: string | null
  venue_postcode: string | null
  self_paced: boolean
  course_public: boolean
  bought: boolean
  attends: boolean
  learners: Learner[] | null
  failed_refund: boolean
}

const PLACE = sql`
  o.id, o.ref, p.ref payment_ref, o.course_id, o.course_title, o.package_name, o.package_includes, o.quantity, o.status::text status, o.created_at,
  o.starts_on::text order_starts_on, coalesce(o.seller_name, org.name) provider, case when org.status = 'active' then org.slug end provider_slug,
  k.method, dm.name method_name, k.sessions, coalesce(k.starts_on, o.starts_on)::text starts_on, coalesce(k.ends_on, o.starts_on)::text ends_on,
  k.join_url, k.details, k.cancelled_at is not null date_cancelled,
  v.name venue_name, v.street venue_street, v.city venue_city, v.postcode venue_postcode,
  o.self_paced, -- as booked, never the course's options as they are now (QA: a self-paced place read as "date to be arranged")
  coalesce(c.status = 'live' and org.status = 'active', false) course_public,
  w.bought, w.attends,
  -- a refund on it that Stripe couldn't make (OR-9): its money is counted as given back in the ledger, but hasn't reached the buyer
  -- yet, so the pages say "Refund in progress" rather than Refunded or Part refunded until our team settles it
  exists (select 1 from public.refunds fr where fr.order_id = o.id and fr.status = 'failed') failed_refund,
  -- a booking's learners by name, as every page and email lists them: they are saved at the same moment, so the order they were
  -- typed in isn't kept (decided 15 Dec 2026, QA STF-3); the signed-in learner is put first on the page
  (select json_agg(json_build_object('firstName', d.first_name, 'lastName', d.last_name, 'email', d.email,
       'firstAid', case when x.id is not null then (case when x.refunded_at is null then 'booked' else 'refunded' end) else d.first_aid end) order by lower(d.first_name), lower(d.last_name), d.id)
     from public.order_delegates d left join public.order_extras x on x.delegate_id = d.id where d.order_id = o.id) learners`
const PLACE_FROM = sql`
  who w join public.orders o on o.id = w.order_id
  join public.organisations org on org.id = o.provider_id
  left join public.payments p on p.id = o.payment_id
  left join public.cohorts k on k.id = o.cohort_id
  left join public.delivery_methods dm on dm.slug = k.method
  left join public.venues v on v.id = k.venue_id
  left join public.courses c on c.id = o.course_id`

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const londonDay = (at: string | Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(at))

// where a place is in time: to come, under way, finished; a self-paced one is "current" for a year (as booked: orders.self_paced);
// one whose date is still to be arranged stays to come until it is given its date (it turned "completed" after a year: QA review)
function stateOf(r: PlaceRow, today: string): 'upcoming' | 'in_progress' | 'completed' {
  if (r.self_paced) return addDays(londonDay(r.created_at), SELF_PACED_DAYS) >= today ? 'upcoming' : 'completed'
  if (!r.starts_on) return 'upcoming'
  if ((r.ends_on ?? r.starts_on) < today) return 'completed'
  return r.starts_on <= today ? 'in_progress' : 'upcoming'
}

// A booked place as the account shows it. `me` is the person's own name on it (a learner who didn't buy it sees only themself).
function placeOf(r: PlaceRow, today: string, email: string | null) {
  const learners = (r.learners ?? []).map((l) => ({ name: `${l.firstName} ${l.lastName}`.trim(), email: l.email, me: email !== null && l.email === email, firstAid: l.firstAid ?? null }))
  const finished = stateOf(r, today) === 'completed'
  return {
    ref: r.ref,
    paymentRef: r.payment_ref,
    courseId: r.course_id,
    title: r.course_title,
    href: r.course_public ? `/course/${r.course_id}` : null,
    packageName: r.package_name,
    packageIncludes: r.package_includes ?? null,
    provider: r.provider,
    providerHref: r.provider_slug ? `/providers/${r.provider_slug}` : null,
    // classroom, live-online, self-paced, or null: a date still to be arranged by the provider (a staff booking without a date)
    mode: r.method ?? (r.self_paced ? 'self-paced' : null),
    modeName: r.method_name,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    sessions: r.sessions ?? [],
    venue: r.venue_name ? { name: r.venue_name, street: r.venue_street, city: r.venue_city, postcode: r.venue_postcode } : null,
    // the meeting link is for the people on the course, while it still goes ahead: not finished, its date not cancelled, the booking
    // still paid (never for a cancelled or refunded one: QA AR-3)
    joinUrl: (r.attends || r.bought) && !finished && !r.date_cancelled && (r.status === 'paid' || r.status === 'part_refunded') ? r.join_url : null,
    details: r.details,
    dateCancelled: r.date_cancelled,
    bookedAt: new Date(r.created_at).toISOString(),
    status: r.status,
    state: stateOf(r, today),
    bought: r.bought,
    attends: r.attends,
    quantity: r.bought ? r.quantity : learners.filter((l) => l.me).length || 1,
    learners: r.bought ? learners : learners.filter((l) => l.me),
    // a refund Stripe couldn't make, still being sorted out by our team (OR-9): "Refund in progress", never Refunded
    failedRefund: r.failed_refund,
  }
}

// ---- the money of a booking, for Purchase history and the receipt (plan R1) ------------------------------------------------------
type MoneyRow = PlaceRow & {
  payment_id: string | null
  channel: string
  paid_at: string | null
  payment_status: string | null
  refund_why: string | null
  charged_pence: number | null
  payment_wallet_pence: number | null
  unit_pence: number
  gross_pence: number
  discount_pence: number
  saver_pence: number
  wallet_pence: number
  coupon_code: string | null
  order_method: string
  seller_name: string | null
  seller_vat_number: string | null
  seller_city: string | null
  terms_own: boolean
  buyer_name: string
  buyer_email: string
  buyer_company: string | null
  billing_line1: string | null
  billing_city: string | null
  billing_postcode: string | null
  given_pence: number
}
const MONEY = sql`
  ${PLACE}, o.payment_id, o.channel, p.paid_at, p.status::text payment_status, case when p.status = 'refunded' then ${REFUND_WHY_SQL} end refund_why,
  p.amount_pence charged_pence, p.wallet_pence payment_wallet_pence,
  o.unit_pence, o.gross_pence, o.discount_pence, o.saver_pence, o.wallet_pence, o.coupon_code, o.method::text order_method,
  o.seller_name, o.seller_vat_number, o.seller_city, o.provider_terms_id is not null terms_own,
  o.buyer_name, o.buyer_email, o.buyer_company, o.billing_line1, o.billing_city, o.billing_postcode,
  -- what the buyer got back (refunds, a cancellation, a lost dispute): the ledger's reversals, gross less the discount undone
  coalesce((select -(sum(l.gross_pence) - sum(l.discount_pence)) from public.ledger_entries l
            where l.order_id = o.id and l.type in ('refund', 'cancel', 'dispute')), 0)::int given_pence`

// how a booking was paid: the card or Klarna part of a payment, and the wallet part; nothing at all (a 100% discount) is free
const methodOf = (rows: MoneyRow[]) => {
  const ways = new Set(rows.map((r) => r.order_method))
  return ways.has('bnpl') ? 'bnpl' : ways.has('card') ? 'card' : ways.has('invoice') ? 'invoice' : ways.has('payment_link') ? 'payment_link' : ways.has('wallet') ? 'wallet' : 'free'
}
// a booking's status from its courses': all given back → refunded (or cancelled), some → part refunded
const statusOf = (rows: MoneyRow[]) => {
  if (lateRefunded(rows)) return 'late_refunded'
  const s = rows.map((r) => r.status)
  if (s.every((x) => x === 'cancelled')) return 'cancelled'
  if (s.every((x) => x === 'refunded' || x === 'cancelled')) return 'refunded'
  if (s.some((x) => x !== 'paid')) return 'part_refunded'
  return 'paid'
}

// One purchase: an online booking (a payment, BK-…, with one order per course) or a staff booking (one order, RT-…, booked by our
// team: no payment; a receipt when it was paid by invoice, none for a free place).
function purchaseOf(rows: MoneyRow[]) {
  const first = rows[0]
  const online = Boolean(first.payment_id)
  const paid = rows.reduce((n, r) => n + r.gross_pence - r.discount_pence, 0)
  return {
    ref: online ? first.payment_ref! : first.ref,
    online,
    // our team booked it (orders.channel, M5-47): the "Booked by our team" words; online above stays where the money is (a payment)
    staff: first.channel === 'staff',
    // the provider took it by phone (M5-37): "Booked with {provider}"; a payment link our team sent stays "Booked by our team"
    bookedWith: first.channel === 'provider' ? first.seller_name : null,
    at: new Date(first.paid_at ?? first.created_at).toISOString(),
    titles: rows.map((r) => r.course_title),
    paidPence: paid,
    walletPence: online ? (first.payment_wallet_pence ?? 0) : rows.reduce((n, r) => n + r.wallet_pence, 0),
    method: methodOf(rows),
    status: statusOf(rows),
    // a refund on one of its courses that Stripe couldn't make (OR-9): its pill says "Refund in progress"
    failedRefund: rows.some((r) => r.failed_refund),
    // a late payment refunded in full gave back all of it (no ledger line: nothing was booked)
    givenPence: lateRefunded(rows) ? paid : rows.reduce((n, r) => n + r.given_pence, 0),
    // an online booking, or one our team booked on a paid invoice (decided 15 Dec 2026); a free place has nothing paid, so no receipt
    // (our team's, or a provider's given by phone, M5-37)
    receipt: (online || methodOf(rows) === 'invoice') && !lateRefunded(rows) && !(first.channel === 'provider' && methodOf(rows) === 'free'),
  }
}

const notFound = () => new TRPCError({ code: 'NOT_FOUND', message: 'We could not find that booking.' })

// the reference of a booking (BK-2026-123456) or of one course in it (RT-2026-123456)
const ref = z.string().trim().toUpperCase().regex(/^(BK|RT)-\d{4}-\d{4,6}$/)

// ---- a learner's refund request (M5-11) -------------------------------------------------------------------------------------
// The buyer asks for the whole booking with a reason (D3: the provider then accepts all or part, M5-13, and our team approves, M5-15).
// Allowed while it holds money left to give back, nothing is open on it (a request, requested or accepted, or a dispute), no earlier
// request from them on it was refused (the provider's "no" or our team's decline is final: RQ1, RQ2) and the course hasn't ended
// (S1, London days): a date's last day; self-paced, 14 days after buying (the day payouts count it delivered; the user, 18 Dec); a
// date still to be arranged, any time. After that, by contacting us. A guest buyer asks once signed in by the emailed link (S2).
const REFUND_REASON = z.string().trim().min(10, 'Tell the provider why, in at least 10 characters.').max(1000, 'Keep it to 1,000 characters.')
const refundRefused = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message })

/** Each order's facts for the refund rules (refundStanding.mts), read once: the same sums as the admin's moneyOf, the open request and
 *  dispute (the shared open rule), a refused one, the course's last day, the buyer's latest request, and (`terms`) the provider's terms
 *  as the buyer accepted them when booking (the order's saved version; null: ReadTraining's terms apply). */
type FactsRow = {
  id: string; ref: string; status: string; paid: number; given: number; open_refunds: number; open_disputes: number; has_open_refund: boolean; has_open_dispute: boolean
  refused: boolean; last_day: string | null; provider: string; provider_id: string; course_title: string; choosing: boolean
  r_status: string | null; r_back_via: string | null; r_asked: number | null; r_amount: number | null; r_reply: string | null; r_by: string | null; r_note: string | null; r_outside: number | null; r_failure: string | null; r_by_dispute: boolean | null
  t_policy: string | null; t_terms: string | null
}
async function refundFacts(db: Reader, orderIds: string[]): Promise<FactsRow[]> {
  if (!orderIds.length) return []
  return db.execute<FactsRow>(sql`
    select o.id, o.ref, o.status::text status, (o.gross_pence - o.discount_pence)::int paid,
      ${moneySums('o')},
      exists (select 1 from public.refunds r where r.order_id = o.id and ${refundIsOpen('r')}) has_open_refund,
      ${disputeOpenOn('o.id')} has_open_dispute,
      exists (select 1 from public.refunds r where r.order_id = o.id and r.asked_by = 'learner' and r.status::text in ('rejected', 'declined')) refused,
      ${waitingOn('o')} choosing,
      (case when o.self_paced then ((o.created_at at time zone 'Europe/London')::date + 14) else coalesce(k.ends_on, o.starts_on) end)::text last_day,
      g.name provider, g.id provider_id, o.course_title,
      lr.status r_status, lr.back_via r_back_via, lr.asked_pence r_asked, lr.amount_pence r_amount, lr.provider_reply r_reply, lr.requested_by r_by, lr.decision_note r_note, lr.back_outside_pence r_outside, lr.failure_reason r_failure, lr.by_dispute r_by_dispute,
      t.cancellation_policy t_policy, t.booking_terms t_terms
    from public.orders o join public.organisations g on g.id = o.provider_id left join public.cohorts k on k.id = o.cohort_id
      left join lateral (select r.status::text status, r.back_via, r.asked_pence, r.amount_pence, r.provider_reply, r.requested_by, r.decision_note, r.back_outside_pence, r.failure_reason,
                           exists (select 1 from public.activity_log s where s.action = 'refund.settled_by_dispute' and s.metadata->>'refund' = r.id::text) by_dispute from public.refunds r
                         where r.order_id = o.id and r.asked_by in ('learner', 'system') order by r.created_at desc limit 1) lr on true
      left join public.provider_terms t on t.id = o.provider_terms_id
    where o.id in (${sql.join(orderIds.map((id) => sql`${id}::uuid`), sql`, `)})`)
}
const factsOf = (r: FactsRow): RefundFacts => ({
  status: r.status, paid: r.paid, given: r.given, openRefunds: r.open_refunds, openDisputes: r.open_disputes, hasOpenRefund: r.has_open_refund,
  hasOpenDispute: r.has_open_dispute, refusedBefore: r.refused, lastDay: r.last_day, choosing: r.choosing,
  latest: r.r_status ? { status: r.r_status, backVia: r.r_back_via, askedPence: r.r_asked!, amountPence: r.r_amount!, providerReply: r.r_reply, requestedBy: r.r_by, decisionNote: r.r_note, outsidePence: r.r_outside, failureReason: r.r_failure, byDispute: r.r_by_dispute ?? false } : null,
})
/** One course's refund answer for its buyer's pages: the rules' answer, and with `terms` the terms they accepted (the pop-up's). */
function refundOf(r: FactsRow, userId: string, { terms = false } = {}) {
  return {
    ref: r.ref,
    title: r.course_title,
    provider: r.provider,
    ...refundStanding(factsOf(r), ukToday(), userId),
    // its date was cancelled by the provider (M5-41): the buyer's choice page (a full refund or another date)
    choicePath: r.choosing ? choicePath(r.ref, r.id) : null,
    ...(terms ? { terms: r.t_policy || r.t_terms ? { cancellationPolicy: r.t_policy, bookingTerms: r.t_terms } : null } : {}),
  }
}

/** A learner's request for a refund of the whole booking, inside the caller's transaction, by the ONE set of rules (refundStanding):
 *  the learner asking from their account (M5-11), or our team asking on the customer's behalf (M5-15, Q2: its requester is the
 *  customer, so they can withdraw it and are told of each answer; the caller logs who asked). It locks the order, checks the rules
 *  again under the lock, records the request for all that is left, takes the booking out of any payout not sent yet and rings the
 *  provider's refund roles. `refused` words a refusal for its reader. */
export async function askRefund(tx: Tx, orderId: string, a: { requestedBy: string | null; reason: string; ip: string | null; refused: (why: RefundWhy) => Error }) {
  const o = await lockOrder(tx, orderId)
  // the same rules the learner's pages show (refundStanding.mts), read again under the lock
  const [facts] = await refundFacts(tx, [o.id])
  const standing = refundStanding(factsOf(facts), ukToday(), a.requestedBy)
  if (!standing.canAsk) throw a.refused(standing.why!)
  const left = standing.leftPence
  const [row] = await tx.execute<{ id: string }>(sql`
    insert into public.refunds (order_id, kind, asked_by, asked_pence, amount_pence, reason, requested_by)
    values (${o.id}::uuid, 'refund', 'learner', ${left}, ${left}, ${a.reason}, ${a.requestedBy}::uuid) returning id`)
  // the booking waits for the decision: out of any payout not sent yet, logged as the system (the learner asked; architecture A10)
  await takeOutOfPayouts(tx, o, { userId: null, ip: a.ip }, 'refund')
  await addNotice(tx, await providerRecipients(tx, facts.provider_id, 'provider.refunds.decide'), {
    kind: 'provider.refund',
    title: `${facts.provider}: refund requested on ${o.ref}, ${o.course_title}`,
    link: `/provider/requests?ref=${encodeURIComponent(o.ref)}`,
  })
  return { id: row.id, askedPence: left, ref: o.ref, providerId: facts.provider_id, provider: facts.provider, course: o.course_title }
}

/** The buyer's own order by its RT- reference, or not found (a learner who didn't buy it, or someone else's). */
async function boughtOrder(db: Reader, userId: string, ref: string) {
  const email = await confirmedEmail(db, userId)
  const [o] = await db.execute<{ id: string }>(sql`
    with ${whose(userId, email)}
    select o.id from who join public.orders o on o.id = who.order_id where who.bought and o.ref = ${ref}`)
  if (!o) throw notFound()
  return o.id
}

export const bookingsRouter = createTRPCRouter({
  // My Learning: every course the person is booked on, as buyer or learner, paid or part refunded: soonest first
  learning: protectedProcedure.query(async ({ ctx }) => {
    const email = await confirmedEmail(ctx.db, ctx.user.id)
    const rows = await ctx.db.execute<PlaceRow>(sql`
      with ${whose(ctx.user.id, email)}
      select ${PLACE} from ${PLACE_FROM}
      where o.status in ${LEARNING}
      order by coalesce(k.starts_on, o.starts_on, (o.created_at at time zone 'Europe/London')::date), o.created_at`)
    const today = ukToday()
    return { places: rows.map((r) => placeOf(r, today, email)), emailConfirmed: email !== null }
  }),

  // Purchase history: what the person bought (never a booking they are only a learner on), newest first, PURCHASES_PAGE bookings a
  // page with the total. A booking is its payment (BK-…), or the order itself for one with none (a staff booking): it is paged as one,
  // so its courses are never split across two pages. A page past the last gives the last page (`page` says which was sent).
  purchases: protectedProcedure.input(z.object({ page: z.number().int().min(1).max(10000).default(1) })).query(async ({ ctx, input }) => {
    const email = await confirmedEmail(ctx.db, ctx.user.id)
    const mine = sql`w.bought and ${BUYER_SEES}`
    // the page's bookings, in the list's order (a booking takes the place of its newest course, as the list groups them), with the total
    const keys = await ctx.db.execute<{ k: string; total: number; page: number }>(sql`
      with ${whose(ctx.user.id, email)},
      bought as (
        select coalesce(o.payment_id, o.id) k, coalesce(p.paid_at, o.created_at) at, o.created_at, o.ref
        from who w join public.orders o on o.id = w.order_id left join public.payments p on p.id = o.payment_id
        where ${mine}
      ),
      booking as (select k, max(at) at, min(created_at) first_at, min(ref) first_ref from bought group by k),
      n as (select count(*)::int total from booking),
      shown as (select least(${input.page}::int, greatest(1, ceil(total / ${PURCHASES_PAGE}::numeric)::int)) page from n)
      select b.k, n.total, s.page from booking b cross join n cross join shown s
      order by b.at desc, b.first_at, b.first_ref, b.k
      limit ${PURCHASES_PAGE}::int offset (select (page - 1) * ${PURCHASES_PAGE}::int from shown)`)
    if (!keys.length) return { purchases: [], total: 0, page: 1, perPage: PURCHASES_PAGE }
    const rows = await ctx.db.execute<MoneyRow>(sql`
      with ${whose(ctx.user.id, email)}
      select ${MONEY} from ${PLACE_FROM}
      where ${mine} and coalesce(o.payment_id, o.id) in (${sql.join(keys.map((x) => sql`${x.k}::uuid`), sql`, `)})
      order by coalesce(p.paid_at, o.created_at) desc, o.created_at, o.ref`)
    const groups = new Map<string, MoneyRow[]>(keys.map((x) => [x.k, []]))
    for (const r of rows) groups.get(r.payment_id ?? r.id)?.push(r)
    // each course's refund answer (M5-12): the Request a refund button, or why not, and the request's state; only the page's courses
    const refunds = new Map((await refundFacts(ctx.db, rows.map((r) => r.id))).map((f) => [f.id, refundOf(f, ctx.user.id)]))
    return {
      purchases: [...groups.values()].filter((g) => g.length).map((g) => ({ ...purchaseOf(g), refunds: g.map((r) => refunds.get(r.id)!).filter(Boolean) })),
      total: keys[0].total,
      page: keys[0].page,
      perPage: PURCHASES_PAGE,
    }
  }),

  // One booking, by its reference: an online booking (BK-…) or one course of it or a staff booking (RT-…). The buyer gets the whole
  // booking with its receipt figures; a learner who didn't buy it, their own place on each course. Anything else is "not found",
  // the same answer as a reference that doesn't exist.
  get: protectedProcedure.input(z.object({ ref })).query(async ({ ctx, input }) => {
    const email = await confirmedEmail(ctx.db, ctx.user.id)
    const byRef = input.ref.startsWith('BK-')
      ? sql`p.ref = ${input.ref}`
      : sql`(o.ref = ${input.ref} or (o.payment_id is not null and o.payment_id = (select x.payment_id from public.orders x where x.ref = ${input.ref})))`
    const rows = await ctx.db.execute<MoneyRow>(sql`
      with ${whose(ctx.user.id, email)}
      select ${MONEY} from ${PLACE_FROM}
      where ${byRef} and ${BUYER_SEES}
      order by o.created_at, o.ref`)
    if (!rows.length) throw notFound()
    const today = ukToday()
    const bought = rows.every((r) => r.bought)
    // a learner sees only the courses they are on, and only while they are booked; asked by one course's reference (RT-…), only that one
    const shown = bought ? rows : rows.filter((r) => r.attends && (r.status === 'paid' || r.status === 'part_refunded') && (input.ref.startsWith('BK-') || r.ref === input.ref))
    if (!shown.length) throw notFound()
    const places = shown.map((r) => placeOf(r, today, email))
    if (!bought) return { role: 'learner' as const, ref: input.ref, places, money: null }

    const first = rows[0]
    const online = Boolean(first.payment_id)
    const extras = await extrasOf(ctx.db, rows.map((r) => r.id))
    // each course's refund answer (M5-12), with the terms the buyer accepted when booking (the pop-up shows them)
    const refunds = (await refundFacts(ctx.db, rows.map((r) => r.id))).map((f) => refundOf(f, ctx.user.id, { terms: true }))
    return {
      role: 'buyer' as const,
      ref: online ? first.payment_ref! : first.ref,
      places,
      money: {
        refunds,
        online,
        staff: first.channel === 'staff',
        bookedWith: first.channel === 'provider' ? first.seller_name : null, // taken by the provider by phone (M5-37)
        receipt: (online || methodOf(rows) === 'invoice') && !lateRefunded(rows) && !(first.channel === 'provider' && methodOf(rows) === 'free'), // a late refund: nothing was booked; a free place: nothing paid
        status: statusOf(rows),
        failedRefund: rows.some((r) => r.failed_refund),
        // a late payment refunded in full: why, in the words of its refund email
        refundReason: lateRefunded(rows) ? FAILED_REASONS[refundWhy(first.refund_why)] : null,
        paidAt: new Date(first.paid_at ?? first.created_at).toISOString(),
        method: methodOf(rows),
        buyer: {
          name: first.buyer_name,
          email: first.buyer_email,
          company: first.buyer_company,
          // the billing address one part a line (street, town, postcode), as the receipt prints it
          address: [first.billing_line1, first.billing_city, first.billing_postcode].filter(Boolean),
        },
        // one line per course, as the checkout saved it: full price, the Skill Saver and coupon parts of the discount (Read Training's,
        // plan D4), what was paid, the VAT inside the full price for a VAT-registered seller (M8), and the seller as on the day (R1)
        lines: rows.map((r) => ({
          ref: r.ref,
          title: r.course_title,
          packageName: r.package_name,
          packageIncludes: r.package_includes ?? null,
          quantity: r.quantity,
          unitPence: r.unit_pence,
          // first aid bought for learners who needed it, each with its reference (part of grossPence; decided 14 Dec 2026)
          extras: (extras.get(r.id) ?? []).map((x) => ({ ref: x.ref, name: x.name, pricePence: x.pricePence, learner: x.learner, refunded: x.refunded })),
          grossPence: r.gross_pence,
          saverPence: r.saver_pence,
          couponPence: r.discount_pence - r.saver_pence,
          couponCode: r.coupon_code,
          paidPence: r.gross_pence - r.discount_pence,
          // the VAT inside what the learner paid, as the confirmation email says (plan line 86; the order keeps the provider's VAT on
          // the full price for its records: QA AR-4)
          vatPence: r.seller_vat_number ? vatIn(r.gross_pence - r.discount_pence) : 0,
          status: r.status,
          failedRefund: r.failed_refund,
          givenPence: r.given_pence,
          seller: { name: r.seller_name ?? r.provider, city: r.seller_city, vatNumber: r.seller_vat_number, ownTerms: r.terms_own, recorded: r.seller_name !== null },
        })),
        grossPence: rows.reduce((n, r) => n + r.gross_pence, 0),
        saverPence: rows.reduce((n, r) => n + r.saver_pence, 0),
        couponPence: rows.reduce((n, r) => n + r.discount_pence - r.saver_pence, 0),
        paidPence: rows.reduce((n, r) => n + r.gross_pence - r.discount_pence, 0),
        walletPence: online ? (first.payment_wallet_pence ?? 0) : rows.reduce((n, r) => n + r.wallet_pence, 0),
        chargedPence: online ? (first.charged_pence ?? 0) : null,
        givenPence: lateRefunded(rows) ? rows.reduce((n, r) => n + r.gross_pence - r.discount_pence, 0) : rows.reduce((n, r) => n + r.given_pence, 0),
      },
    }
  }),

  // The buyer asks for a refund of the whole booking (M5-11). Under the order's row lock, so two clicks or two tabs make one request.
  requestRefund: protectedProcedure.input(z.object({ ref, reason: REFUND_REASON })).mutation(async ({ ctx, input }) => {
    await limit(ctx, 'refundRequest')
    const orderId = await boughtOrder(ctx.db, ctx.user.id, input.ref)
    const out = await ctx.db.transaction(async (tx) => {
      const asked = await askRefund(tx, orderId, { requestedBy: ctx.user.id, reason: input.reason, ip: ctx.ip, refused: (why) => refundRefused(REFUND_REFUSED[why]) })
      await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'student', organisationId: asked.providerId, action: 'refund.requested', targetType: 'order', targetId: asked.ref, metadata: { pounds: (asked.askedPence / 100).toFixed(2), reason: input.reason }, ip: ctx.ip })
      return { id: asked.id, askedPence: asked.askedPence }
    })
    // after the commit: the learner's and the provider's emails (M5-17)
    await afterRefundChange(ctx.db, out.id)
    return out
  }),

  // The learner takes back their own request while the provider hasn't answered (RQ3). The booking goes back into the next payout run.
  withdrawRefund: protectedProcedure.input(z.object({ ref })).mutation(async ({ ctx, input }) => {
    await limit(ctx, 'refundRequest')
    const orderId = await boughtOrder(ctx.db, ctx.user.id, input.ref)
    const withdrawn = await ctx.db.transaction(async (tx) => {
      // the request first, then the order: the same order every decision on it locks them in
      const [r] = await tx.execute<{ id: string; status: string; requested_by: string | null; asked_by: string }>(sql`
        select id, status::text status, requested_by, asked_by from public.refunds where order_id = ${orderId}::uuid and ${refundIsOpen()}
        order by created_at desc limit 1 for update`)
      if (!r || r.asked_by !== 'learner' || r.requested_by !== ctx.user.id) throw refundRefused('There is no refund request of yours waiting on this booking.')
      if (r.status !== 'requested') throw refundRefused('The provider has already answered this request, so it can’t be withdrawn.')
      const o = await lockOrder(tx, orderId)
      await tx.execute(sql`update public.refunds set status = 'withdrawn' where id = ${r.id}::uuid`)
      await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'student', organisationId: o.provider_id, action: 'refund.withdrawn', targetType: 'order', targetId: o.ref, metadata: {}, ip: ctx.ip })
      // the provider's refund team is told it has nothing to decide any more (K2)
      const [g] = await tx.execute<{ name: string }>(sql`select name from public.organisations where id = ${o.provider_id}::uuid`)
      await addNotice(tx, await providerRecipients(tx, o.provider_id, 'provider.refunds.decide'), {
        kind: 'provider.refund',
        title: `${g?.name ?? 'Your provider'}: refund request withdrawn on ${o.ref}`,
        link: `/provider/requests?ref=${encodeURIComponent(o.ref)}`,
      })
      return r.id
    })
    // after the commit (a withdrawn request sends no email, M5-17: called so every change goes the same way)
    await afterRefundChange(ctx.db, withdrawn)
    return { ok: true }
  }),
})
