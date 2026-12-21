import { z } from 'zod'

import { sql } from '@readtraining/db'

import { DATE_FROM, DATE_STATE, dateProblem, placesBookedSql, type DateState } from '../../lib/bookings.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { splitOf } from '../../lib/money.mjs'
import { defaultCommission } from '../admin/commission.mjs'
import { feeFor, fees } from '../admin/money.mjs'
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
    if (l.problem || l.totalPence === null) return blank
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
