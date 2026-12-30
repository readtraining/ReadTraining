import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { orderDelegates, orderExtras, orders, payments, sql } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import { allowed, LIMITS } from '../../lib/rateLimit.mjs'
import { DATE_FROM, DATE_STATE, dateProblem, learnerOnDate, placesBookedSql, type DateSeen, type DateState } from '../../lib/bookings.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { splitOf } from '../../lib/money.mjs'
import { formatPostcode } from '../../lib/postcode.mjs'
import { afterAnswer } from '../../lib/notify.mjs'
import { termsVersion } from '../../lib/sellers.mjs'
import { defaultCommission } from '../admin/commission.mjs'
import { feeFor, fees, newRef } from '../admin/money.mjs'
import { existingAccount } from './account.mjs'
import { afterPayment, ringBooked } from './after.mjs'
import { FIRST_AID_NAME } from './quote.mjs'
import { markPaid } from './start.mjs'
import { ukToday } from '../provider/courses.mjs'
import { includedCourses, includedIds, siaCourse, type IncludedCourse, type Tier } from '../provider/plans.mjs'
import { loadQuote, MAX_PLACES, priceOf, priceQuote, type QuoteLine } from './quote.mjs'

// An order taken by hand (M5-36 to M5-40, docs/phase-8-build-detail.md): a provider's New order (channel 'provider') or our team's
// payment link (channel 'staff'), for a customer on the phone. One shared server step, so the two never drift apart:
//   - priced by the checkout's own quote (quote.mts loadQuote / priceQuote) from the database alone: never a price from the page, no
//     coupon, no Skill Saver, no wallet; a date under way may be booked (the provider or our team decides who joins late), with a
//     30-minute link;
//   - the fees are what comes off the provider's share (brief check B2): the customer pays the course's price and nothing more;
//   - paid free (the provider gives the place: `provider.orders.free`, owner and admin; never first aid, T2) or by a payment link
//     (the customer types their card into Stripe's own fields on our pay page). No card typed by anyone else, and no offline payment
//     until the client decides (C2).

type Writer = typeof Db | Parameters<Parameters<typeof Db.transaction>[0]>[0]

/** The most lines one order holds (a phone booking is a handful of courses). */
export const MAX_HAND_LINES = 20
export const HAND_METHODS = ['payment_link', 'free'] as const
export type HandMethod = (typeof HAND_METHODS)[number]

export const handLine = z
  .object({
    cohortId: z.string().uuid().optional(), // a date
    courseId: z.number().int().positive().optional(), // or the course's self-paced option
    package: z.string().trim().min(1).max(60).optional(),
    quantity: z.number().int('Enter a whole number of places.').min(1, 'Book at least 1 place.').max(MAX_PLACES, `Book ${MAX_PLACES} places or fewer.`),
    // how many of the line's learners need first aid (the quote shows it; placing the order counts it from the learners' own answers)
    firstAidNeed: z.number().int().min(0).max(MAX_PLACES).optional(),
  })
  .refine((l) => Boolean(l.cohortId) !== Boolean(l.courseId), { message: 'Each line is a date or a self-paced course.' })
export type HandLine = z.infer<typeof handLine>

export const handQuoteInput = z.object({
  method: z.enum(HAND_METHODS),
  lines: z.array(handLine).min(1, 'Add a course.').max(MAX_HAND_LINES, `An order can hold up to ${MAX_HAND_LINES} courses.`),
})

// ---- the link's deadline -------------------------------------------------------------------------------------------------------
const HOUR = 3_600_000
const ukDay = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(at)
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
/** The instant a UK day starts (midnight Europe/London), across the clock changes (they happen at 01:00 GMT, never at midnight). */
export function ukMidnight(iso: string): Date {
  const utc = Date.parse(`${iso}T00:00:00Z`)
  const wall = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hourCycle: 'h23' }).format(new Date(utc))
  // London is GMT (0) or BST (+1): at midnight UTC the wall clock reads 00 or 01
  return new Date(utc - Number(wall) * HOUR)
}

/**
 * When a payment link stops taking payment (decided by the user, 17 Dec 2026): 24 hours, never past 23:59:59 UK time on the day before
 * the course starts; booked on the day before, the day itself or for a date under way, 30 minutes (paid during the call). A
 * self-paced place, or no date: 24 hours. `startsOn` is the earliest first day of the order's dated lines (null: none).
 */
export function linkDeadline(now: Date, startsOn: string | null): Date {
  const day = new Date(now.getTime() + 24 * HOUR)
  if (!startsOn) return day
  const dayBefore = addDays(startsOn, -1)
  if (ukDay(now) >= dayBefore) return new Date(now.getTime() + 30 * 60_000)
  const cap = new Date(ukMidnight(startsOn).getTime() - 1000) // 23:59:59 UK on the day before
  return cap < day ? cap : day
}

// ---- what the form offers --------------------------------------------------------------------------------------------------------
// a package as the form offers it: its price, what it includes and whether that includes first aid (the checkout's own rule, priceOf);
// one that can't be booked (an SIA course's first aid not taught in a classroom) is left out
function packagesFor(tiers: Tier[] | null, own: { pricePence: number | null; wasPricePence: number | null; sia: boolean }, included: Map<number, IncludedCourse>) {
  if (!tiers?.length) return null
  return tiers.flatMap((t) => {
    const p = priceOf(tiers, own, t.name, included)
    return 'problem' in p ? [] : [{ name: t.name, pricePence: p.unitPence, includes: (p.includes ?? []).map((x) => x.name), firstAid: p.firstAidIncluded }]
  })
}

export type HandOption = {
  id: number
  title: string
  methods: string[]
  sia: boolean
  firstAidPence: number | null // the course's own first aid price, on its SIA classroom dates
  selfPaced: { pricePence: number | null; packages: ReturnType<typeof packagesFor> } | null
  dates: { id: string; method: string; startsOn: string; endsOn: string; started: boolean; placesLeft: number; capacity: number; place: string | null; pricePence: number; packages: ReturnType<typeof packagesFor>; firstAid: boolean }[]
}

/**
 * The provider's courses an order can be taken for, with their dates that can be sold now or are under way (the checkout's own rule,
 * lib/bookings.mts dateProblem, a date under way allowed) and their self-paced option when it takes bookings. Only live courses of an
 * active provider; each date with its places left, venue, price, packages and whether its learners are asked the first aid question.
 */
export async function handOptions(db: Writer, organisationId: string): Promise<HandOption[]> {
  const today = ukToday()
  const courses = await db.execute<{ id: number; title: string; methods: string[]; closed_methods: string[]; price_pence: number | null; tiers: Tier[] | null; sia: boolean; first_aid_pence: number | null }>(sql`
    select c.id, c.title, coalesce(c.methods, '{}') methods, coalesce(c.closed_methods, '{}') closed_methods, c.price_pence, p.tiers, coalesce(${siaCourse('c')}, false) sia, c.first_aid_pence
    from public.courses c join public.organisations o on o.id = c.organisation_id left join public.price_plans p on p.id = c.plan_id
    where c.organisation_id = ${organisationId}::uuid and c.kind = 'provider' and c.status = 'live' and o.status = 'active'
    order by lower(c.title), c.id`)
  if (!courses.length) return []
  const ids = sql.join(courses.map((c) => sql`${c.id}`), sql`, `)
  const dates = await db.execute<DateState & { taken: number; venue: string | null; city: string | null; price_pence: number; was_price_pence: number | null; tiers: Tier[] | null }>(sql`
    select ${DATE_STATE}, ${placesBookedSql(sql`k.id`)} taken, v.name venue, v.city, k.price_pence, k.was_price_pence, p.tiers
    from ${DATE_FROM} left join public.venues v on v.id = k.venue_id left join public.price_plans p on p.id = k.plan_id
    where k.course_id in (${ids}) and k.cancelled_at is null and k.ends_on >= ${today}::date
    order by k.starts_on, k.created_at`)
  const open = dates.filter((d) => !dateProblem(d, today, { startedOk: true }))
  const included = await includedCourses(db, includedIds([...open.map((d) => d.tiers), ...courses.map((c) => c.tiers)]))
  return courses.map((c) => {
    const spOpen = c.methods.includes('self-paced') && !c.closed_methods.includes('self-paced')
    return {
      id: c.id,
      title: c.title,
      methods: c.methods,
      sia: c.sia,
      firstAidPence: c.sia ? c.first_aid_pence : null,
      selfPaced: spOpen ? { pricePence: c.price_pence, packages: packagesFor(c.tiers, { pricePence: c.price_pence, wasPricePence: null, sia: c.sia }, included) } : null,
      dates: open.filter((d) => d.course_id === c.id).map((d) => ({
        id: d.id,
        method: d.method,
        startsOn: d.starts_on,
        endsOn: d.ends_on,
        started: d.starts_on <= today,
        placesLeft: Math.max(0, d.capacity - d.taken),
        capacity: d.capacity,
        place: d.venue ? [d.venue, d.city].filter(Boolean).join(', ') : null,
        pricePence: d.price_pence,
        packages: packagesFor(d.tiers, { pricePence: d.price_pence, wasPricePence: d.was_price_pence, sia: c.sia }, included),
        firstAid: d.method === 'classroom' && c.sia,
      })),
    }
  })
}

// ---- the price -------------------------------------------------------------------------------------------------------------------
export type HandQuoteLine = QuoteLine & { feePence: number; commissionPence: number; earningPence: number }
export type HandQuote = {
  method: HandMethod
  lines: HandQuoteLine[]
  totalPence: number // what the customer pays (B2: the fees are never added to it)
  feePence: number // the card fee, off the provider's share (none on a free order)
  commissionPence: number // Read Training's commission, off the provider's share
  earningPence: number // what the provider receives
  vatPence: number
  ready: boolean
  // when a link sent now would end, and whether it is the 30-minute one (a date tomorrow, today or under way)
  deadline: string | null
  quick: boolean
}

export const NOT_YOURS = 'This isn’t one of your courses.'

/** Which provider each line's course belongs to (by its date or its self-paced course), read before pricing. */
async function ownersOf(db: Writer, lines: HandLine[]): Promise<{ dates: Map<string, string>; courses: Map<number, string> }> {
  const cohortIds = [...new Set(lines.flatMap((l) => (l.cohortId ? [l.cohortId] : [])))]
  const courseIds = [...new Set(lines.flatMap((l) => (l.courseId ? [l.courseId] : [])))]
  const [d, c] = await Promise.all([
    cohortIds.length ? db.execute<{ id: string; org: string }>(sql`select k.id, c.organisation_id org from public.cohorts k join public.courses c on c.id = k.course_id where k.id in (${sql.join(cohortIds.map((id) => sql`${id}::uuid`), sql`, `)})`) : [],
    courseIds.length ? db.execute<{ id: number; org: string }>(sql`select id, organisation_id org from public.courses where id in (${sql.join(courseIds.map((id) => sql`${id}`), sql`, `)})`) : [],
  ])
  return { dates: new Map(d.map((r) => [r.id, r.org])), courses: new Map(c.map((r) => [Number(r.id), r.org])) }
}

/**
 * The price of an order taken by hand, from the database alone. `organisationId`: the provider taking it (each course must be its own;
 * another's line says only that, never its title); null for our team (any provider, Q2: the course's own price). Free: every line £0,
 * no first aid, no fees. A link: the card fee and the commission off each line's full price, as the ledger will split it (splitOf).
 */
export async function handQuote(db: Writer, input: { method: HandMethod; lines: HandLine[] }, organisationId: string | null, now = new Date()): Promise<HandQuote> {
  const free = input.method === 'free'
  // no first aid on a free order (T2): the provider didn't agree to give it
  const lines = input.lines.map((l) => ({ ...l, firstAidNeed: free ? 0 : l.firstAidNeed ?? 0 }))
  const owners = await ownersOf(db, lines)
  const ownerOf = (l: HandLine) => (l.cohortId ? owners.dates.get(l.cohortId) : owners.courses.get(l.courseId!)) ?? null
  const q = priceQuote(lines, await loadQuote(db, lines), null, { startedOk: true })
  const settings = await fees(db)
  const feeBps = feeFor(input.method, settings)
  const providerIds = [...new Set(lines.map(ownerOf).filter((x): x is string => Boolean(x)))]
  const rates = providerIds.length
    ? new Map((await db.execute<{ id: string; commission_bps: number | null }>(sql`select id, commission_bps from public.organisations where id in (${sql.join(providerIds.map((id) => sql`${id}::uuid`), sql`, `)})`)).map((r) => [r.id, r.commission_bps]))
    : new Map<string, number | null>()
  const fallback = (await defaultCommission(db as typeof Db)).bps
  const out: HandQuoteLine[] = q.lines.map((l, i) => {
    const owner = ownerOf(lines[i])
    const blank: HandQuoteLine = { ...l, feePence: 0, commissionPence: 0, earningPence: 0 }
    if (organisationId && owner !== organisationId) {
      // another provider's date or course: nothing about it
      return { ...blank, title: null, provider: null, providerSlug: null, method: null, startsOn: null, endsOn: null, sessions: null, venue: null, packageName: null, includes: null, firstAid: false, firstAidPence: null, firstAidNeed: 0, extrasPence: 0, unitPence: null, wasPence: null, totalPence: null, vatPence: 0, vatPaidPence: 0, placesLeft: null, problem: NOT_YOURS }
    }
    // the checkout's words are about a basket; an order taken by hand has none
    if (l.problem) return { ...blank, problem: l.problem.replace('your basket has', 'this order has') }
    if (l.totalPence === null) return blank
    if (free) return { ...blank, firstAid: false, firstAidPence: null, firstAidNeed: 0, extrasPence: 0, unitPence: 0, wasPence: null, totalPence: 0, vatPence: 0, vatPaidPence: 0 }
    const split = splitOf(l.totalPence, feeBps, (owner ? rates.get(owner) : null) ?? fallback)
    return { ...blank, feePence: split.feePence, commissionPence: split.commissionPence, earningPence: split.providerPence }
  })
  const sum = (f: (l: HandQuoteLine) => number) => out.reduce((n, l) => n + (l.problem ? 0 : f(l)), 0)
  const starts = out.flatMap((l) => (l.cohortId && l.startsOn && !l.problem ? [l.startsOn] : [])).sort()
  const deadline = free ? null : linkDeadline(now, starts[0] ?? null)
  return {
    method: input.method,
    lines: out,
    totalPence: sum((l) => l.totalPence ?? 0),
    feePence: sum((l) => l.feePence),
    commissionPence: sum((l) => l.commissionPence),
    earningPence: sum((l) => l.earningPence),
    vatPence: sum((l) => l.vatPence),
    ready: out.length > 0 && out.every((l) => !l.problem),
    deadline: deadline ? deadline.toISOString() : null,
    quick: deadline ? deadline.getTime() - now.getTime() <= 30 * 60_000 : false,
  }
}

// ---- placing it (M5-37) ----------------------------------------------------------------------------------------------------------
type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]
const digits = (v: string) => v.replace(/\D/g, '')
const text = (max: number, what: string) => z.string().trim().min(1, `Enter ${what}.`).max(max, `Keep ${what} to ${max} characters or fewer.`)
const email = z.string().trim().toLowerCase().max(254).email('Enter an email address in the correct format, like name@example.com.')
const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i
const optional = (max: number) => z.string().trim().max(max).optional().transform((v) => v || null)

export const handLearner = z.object({
  line: z.number().int().min(0).max(MAX_HAND_LINES - 1),
  firstName: text(80, 'the learner’s first name'),
  lastName: text(80, 'the learner’s last name'),
  email,
  phone: z.string().trim().max(30).refine((v) => !v || digits(v).length >= 10, 'Enter a phone number, like 07700 900 982, or leave it empty.').optional().transform((v) => v || null),
  firstAid: z.enum(['have', 'need']).optional(),
})
export type HandLearner = z.infer<typeof handLearner>

export const handOrderInput = handQuoteInput.extend({
  // one per opening of the form: Place pressed twice, or again after a timeout, is one order; a payment link's pay code comes from it
  key: z.string().uuid(),
  buyer: z.object({
    firstName: text(80, 'the customer’s first name'),
    lastName: text(80, 'the customer’s last name'),
    email,
    phone: z.string().trim().max(30).refine((v) => digits(v).length >= 10, 'Enter the customer’s phone number, like 07700 900 982.'),
    company: optional(120),
    street: optional(200),
    city: optional(100),
    postcode: z.string().trim().max(16).optional().refine((v) => !v || POSTCODE.test(v), 'Enter a real postcode, like SW1A 1AA, or leave it empty.').transform((v) => (v ? formatPostcode(v) : null)),
  }),
  // one per place; on a payment link a line may have none, for the customer to fill in on the pay page (not a line that asks the
  // first aid question: those answers are needed now, so the amount never changes after the link is sent)
  learners: z.array(handLearner).max(5000),
  // the two ticks (M5-40): the customer's confirmation and receipt, and each learner's joining instructions
  sendReceipt: z.boolean().default(true),
  sendJoining: z.boolean().default(true),
  seenTotalPence: z.number().int().min(0), // the total the form showed
  note: optional(500),
})
export type HandOrderInput = z.infer<typeof handOrderInput>

export type HandBy = {
  userId: string
  channel: 'provider' | 'staff' // the provider's New order, or our team's payment link
  organisationId: string | null // the provider taking it (its own courses only); null for our team
  ip: string | null
}
export type HandOrderResult = { paymentId: string; ref: string; orders: string[]; paid: boolean; deadline: string | null; already: boolean }

const fieldError = (field: string, message: string) => new TRPCError({ code: 'BAD_REQUEST', message, cause: Object.assign(new Error(message), { field }) })
const refused = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message })

/** A payment link's pay code: the SHA-256 of "pay:" and the payment's key, so never the booking page's view code ("view:"). */
export { payCode } from '../../lib/payCode.mjs'

/**
 * One learner per place, or (a payment link) none on a line for the customer to fill in; each email once on a date (or self-paced
 * course) across the order's lines. A line that asks the first aid question needs its learners and each one's answer now.
 */
export function checkHandLearners(input: Pick<HandOrderInput, 'lines' | 'learners' | 'method'>, asks: boolean[] = []) {
  if (input.learners.some((x) => x.line >= input.lines.length)) throw fieldError('learners', 'A learner is for a course that isn’t in this order.')
  input.lines.forEach((l, i) => {
    const mine = input.learners.filter((x) => x.line === i)
    const later = input.method === 'payment_link' && mine.length === 0
    if (later && asks[i]) throw fieldError('learners', 'Enter the learners for each course that asks the first aid question: their answers decide the price.')
    if (!later && mine.length !== l.quantity) throw fieldError('learners', `Enter one learner for each place: ${l.quantity} ${l.quantity === 1 ? 'place needs' : 'places need'} ${l.quantity} ${l.quantity === 1 ? 'learner' : 'learners'}${input.method === 'payment_link' ? ', or leave them all for the customer to fill in' : ''}.`)
  })
  const seen = new Map<string, Set<string>>()
  for (const x of input.learners) {
    const l = input.lines[x.line]
    const on = l.cohortId ? `date:${l.cohortId}` : `course:${l.courseId}`
    const emails = seen.get(on) ?? new Set<string>()
    if (emails.has(x.email)) throw fieldError('learners', `${x.email} is entered twice on one date. Each place needs a different person.`)
    seen.set(on, emails.add(x.email))
  }
  const missing = input.learners.find((x) => asks[x.line] && !x.firstAid)
  if (missing) throw fieldError('learners', `Answer the first aid question for ${missing.firstName} ${missing.lastName}: do they have a valid Emergency First Aid at Work certificate, or need one?`)
}

/**
 * The shared step (decision 1, P4): saves an order taken by hand, inside the caller's transaction (tests roll it back). The checkout's
 * shape and locks (start.mts): the courses for share, then the dates for update, each by id; the price worked out again under them
 * (handQuote); places across the whole order; one person once per date (learnerOnDate); the seller and terms as they stand; the date's
 * days, times and venue as seen (F2). One payment and one order per line. Free: £0, booked at once through markPaid (the webhook's own
 * step), so its emails go through afterPayment; a payment link: pending until its deadline, paid by Stripe's webhook.
 * `owner`: the account the customer's email already has (read before the transaction).
 */
export async function createHandOrder(tx: Tx, input: HandOrderInput, by: HandBy, owner: string | null, now = new Date()): Promise<HandOrderResult> {
  const free = input.method === 'free'
  const lines = input.lines.map((l, i) => ({ ...l, firstAidNeed: free ? 0 : input.learners.filter((x) => x.line === i && x.firstAid === 'need').length }))
  // the shape first (one per place, each email once), then again with the first aid question once the quote says which lines ask it
  checkHandLearners({ ...input, learners: free ? input.learners.map(({ firstAid: _f, ...x }) => x) : input.learners })

  // 1. the locks, in the checkout's order
  const cohortIds = [...new Set(lines.flatMap((l) => (l.cohortId ? [l.cohortId] : [])))].sort()
  const dated = cohortIds.length ? await tx.execute<{ id: string; course_id: number }>(sql`select id, course_id from public.cohorts where id in (${sql.join(cohortIds.map((id) => sql`${id}::uuid`), sql`, `)})`) : []
  const courseIds = [...new Set([...dated.map((d) => d.course_id), ...lines.flatMap((l) => (l.courseId ? [l.courseId] : []))])].sort((a, b) => a - b)
  if (courseIds.length) await tx.execute(sql`select 1 from public.courses where id in (${sql.join(courseIds.map((id) => sql`${id}`), sql`, `)}) order by id for share`)
  const seen = new Map(cohortIds.length
    ? (await tx.execute<{ id: string; sessions: DateSeen['sessions']; venue_id: string | null }>(sql`select id, sessions, venue_id from public.cohorts where id in (${sql.join(cohortIds.map((id) => sql`${id}::uuid`), sql`, `)}) order by id for update`)).map((d) => [d.id, { sessions: d.sessions, venueId: d.venue_id }])
    : [])

  // 2. the price again, under the locks
  const q = await handQuote(tx, { method: input.method, lines }, by.organisationId, now)
  const stuck = q.lines.find((l) => l.problem)
  if (stuck) throw refused(`${stuck.title ?? 'A course in this order'}: ${stuck.problem!.replace(/\.?$/, '.')}`)
  checkHandLearners(input, q.lines.map((l) => l.firstAid))
  if (q.totalPence !== input.seenTotalPence) {
    throw new TRPCError({ code: 'CONFLICT', message: `The price has changed since the form worked it out: the total is now £${(q.totalPence / 100).toFixed(2)}. Check it, then place the order again.` })
  }
  const onDates = input.learners.flatMap((x) => (lines[x.line].cohortId ? [{ cohort: lines[x.line].cohortId!, email: x.email, name: `${x.firstName} ${x.lastName}` }] : []))
  const taken = await learnerOnDate(tx, onDates)
  if (taken) {
    const name = onDates.find((x) => x.email === taken.email)?.name ?? taken.email
    throw fieldError('learners', `${name} already has a place on this date${taken.held ? ' that is waiting for payment' : ''}. Each person can be booked once on a date.`)
  }

  // 3. the sellers as they stand
  const sellers = new Map(
    (await tx.execute<{ course_id: number; organisation_id: string; name: string; vat_registered: boolean; vat_number: string | null; city: string | null; commission_bps: number | null; cancellation_policy: string | null; booking_terms: string | null }>(sql`
      select c.id course_id, o.id organisation_id, o.name, o.vat_registered, o.vat_number, o.city, o.commission_bps, o.cancellation_policy, o.booking_terms
      from public.courses c join public.organisations o on o.id = c.organisation_id
      where c.id in (${sql.join([...new Set(q.lines.map((l) => l.courseId!))].map((id) => sql`${id}`), sql`, `)})`)).map((r) => [Number(r.course_id), r]),
  )
  const termsOf = new Map<string, string | null>()
  for (const s of sellers.values()) if (!termsOf.has(s.organisation_id)) termsOf.set(s.organisation_id, await termsVersion(tx, s.organisation_id, s.cancellation_policy, s.booking_terms))
  const settings = await fees(tx)
  const fallback = (await defaultCommission(tx as unknown as typeof Db)).bps
  const deadline = free ? null : new Date(q.deadline!)

  // 4. the payment and its orders
  const ref = await newRef(tx, 'BK')
  const [payment] = await tx
    .insert(payments)
    .values({ ref, buyerUserId: owner, buyerEmail: input.buyer.email, idempotencyKey: input.key, amountPence: q.totalPence, discountPence: 0, walletPence: 0, status: 'pending', holdExpiresAt: deadline ?? (sql`now() + interval '15 minutes'` as unknown as Date) })
    .returning({ id: payments.id })
  const refs: string[] = []
  for (const [i, l] of q.lines.entries()) {
    const s = sellers.get(l.courseId!)!
    const method = free ? 'free' : 'payment_link'
    const [order] = await tx
      .insert(orders)
      .values({
        ref: await newRef(tx, 'RT'),
        channel: by.channel,
        paymentId: payment.id,
        buyerUserId: owner,
        buyerName: `${input.buyer.firstName} ${input.buyer.lastName}`,
        buyerEmail: input.buyer.email,
        buyerPhone: input.buyer.phone,
        billingLine1: input.buyer.street,
        billingCity: input.buyer.city,
        billingPostcode: input.buyer.postcode,
        buyerCompany: input.buyer.company,
        providerId: s.organisation_id,
        courseId: l.courseId!,
        courseTitle: l.title!,
        cohortId: l.cohortId,
        dateSeen: l.cohortId ? seen.get(l.cohortId) ?? null : null,
        startsOn: l.startsOn,
        selfPaced: !l.cohortId,
        quantity: l.quantity,
        unitPence: l.unitPence!,
        extrasPence: l.extrasPence,
        grossPence: l.totalPence!,
        discountPence: 0,
        saverPence: 0,
        walletPence: 0,
        vatPence: l.vatPence,
        packageName: l.packageName,
        packageIncludes: l.includes,
        method,
        status: 'pending',
        feeBps: feeFor(method, settings),
        commissionBps: s.commission_bps ?? fallback,
        sellerName: s.name,
        sellerVatNumber: s.vat_registered ? s.vat_number : null,
        sellerCity: s.city,
        providerTermsId: termsOf.get(s.organisation_id) ?? null,
        bookedBy: by.userId,
        sendReceipt: input.sendReceipt,
        sendJoining: input.sendJoining,
        note: input.note,
      })
      .returning({ id: orders.id, ref: orders.ref })
    refs.push(order.ref)
    const mine = input.learners.filter((x) => x.line === i)
    if (mine.length) {
      const kept = await tx.insert(orderDelegates).values(mine.map((x) => ({ orderId: order.id, firstName: x.firstName, lastName: x.lastName, email: x.email, phone: x.phone, firstAid: l.firstAid ? x.firstAid ?? null : null }))).returning({ id: orderDelegates.id, email: orderDelegates.email })
      if (l.firstAidPence && l.extrasPence > 0) {
        const needing = mine.filter((x) => x.firstAid === 'need')
        await tx.insert(orderExtras).values(needing.map((x, n) => ({ orderId: order.id, ref: `${order.ref}-FA${n + 1}`, kind: 'first_aid', name: FIRST_AID_NAME, pricePence: l.firstAidPence!, delegateId: kept.find((d) => d.email === x.email)?.id ?? null, place: n + 1 })))
      }
    }
  }

  // 5. logged as the member or admin who took it (never as the customer)
  await logActivity(tx, {
    actorUserId: by.userId,
    actorIdentity: by.channel === 'provider' ? 'provider' : 'admin',
    organisationId: by.organisationId,
    action: by.channel === 'provider' ? 'provider.order_created' : 'admin.order_link_sent',
    targetType: 'payment',
    targetId: ref,
    metadata: { method: input.method, pounds: (q.totalPence / 100).toFixed(2), orders: refs.length, ...(deadline ? { until: deadline.toISOString() } : {}), ...(input.learners.length < lines.reduce((n, l) => n + l.quantity, 0) ? { learnersLater: true } : {}) },
    ip: by.ip,
  })
  // free: booked now, the webhook's own step (its log line is the system's), and the bell with it
  if (free) {
    await markPaid(tx, payment.id)
    await ringBooked(tx, payment.id)
  }
  return { paymentId: payment.id, ref, orders: refs, paid: free, deadline: deadline?.toISOString() ?? null, already: false }
}

/**
 * Places an order taken by hand: the same form opened once is one order (its key), then the shared step in one transaction, then
 * (free) its account and emails after the commit. A key already used for something else (another provider's order, a learner's
 * checkout) is refused without saying what it is.
 */
export async function placeHandOrder(db: typeof Db, input: HandOrderInput, by: HandBy): Promise<HandOrderResult> {
  const again = async (): Promise<HandOrderResult | null> => {
    const [p] = await db.execute<{ id: string; ref: string; status: string; hold_expires_at: string | null; channel: string | null; provider_id: string | null; booked_by: string | null }>(sql`
      select p.id, p.ref, p.status::text status, p.hold_expires_at, o.channel, o.provider_id, o.booked_by from public.payments p
      left join lateral (select channel, provider_id, booked_by from public.orders where payment_id = p.id order by created_at limit 1) o on true
      where p.idempotency_key = ${input.key}`)
    if (!p) return null
    const mine = p.channel === by.channel && (by.channel === 'provider' ? p.provider_id === by.organisationId : p.booked_by === by.userId)
    if (!mine) throw new TRPCError({ code: 'CONFLICT', message: 'This form can’t place an order. Reload the page and try again.' })
    const refs = await db.execute<{ ref: string }>(sql`select ref from public.orders where payment_id = ${p.id}::uuid order by created_at, id`)
    return { paymentId: p.id, ref: p.ref, orders: refs.map((r) => r.ref), paid: p.status === 'paid', deadline: input.method === 'free' || !p.hold_expires_at ? null : new Date(p.hold_expires_at).toISOString(), already: true }
  }
  const made = await again()
  if (made) return made
  // orders taken by hand, per person (outside review #4): the provider's New order and our team's payment link; the same form sent
  // again (its key) is never counted (pre-push review #5)
  if (!(await allowed('orderCreate', by.userId))) throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: LIMITS.orderCreate.message })
  const owner = await existingAccount(db, input.buyer.email)
  let result: HandOrderResult
  try {
    result = await db.transaction((tx) => createHandOrder(tx, input, by, owner))
  } catch (e) {
    // the same key saved at the same moment by a second press: its order, made once
    if ((e as { cause?: { code?: string } })?.cause?.code === '23505') {
      const same = await again()
      if (same) return same
    }
    throw e
  }
  // after the answer (a large group's emails must not hold it up), never undoing the order: free, its account, bell and booking
  // emails (by the two ticks); a link, the customer's payment link email
  const paymentId = result.paymentId
  afterAnswer(() => afterPayment(db, paymentId))
  return result
}
