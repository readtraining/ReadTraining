import { z } from 'zod'

import { sql } from '@readtraining/db'

import { DATE_FROM, DATE_STATE, dateProblem, placesBookedOn, type DateProblem, type DateState } from '../../lib/bookings.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { ukToday } from '../provider/courses.mjs'
import { includedCourses, includedIds, type IncludedCourse, type Tier } from '../provider/plans.mjs'

type Writer = typeof Db | Parameters<Parameters<typeof Db.transaction>[0]>[0]

// The checkout's price quote (checkout.quote; checkout.start works it out again under the dates' locks before payment). The
// browser sends only what it wants to buy: a date (or a self-paced course), the package chosen and the places. Every price comes
// from the database, so a price changed in the browser (the basket in localStorage) changes nothing.
// Two parts: loadQuote reads what the lines need from the database; priceQuote does the sums from that alone (no database), so
// coupons (M4-14), Skill Saver (M4-50) and VAT (M4-15) each add one step to it and it can be checked with fixed numbers.
// A line that can't be bought says why and is left out of the totals; the quote is `ready` only when every line can be bought.

// the most places one order can hold (orders_amounts in the database); a date's own places are its limit (the brief: the + stops
// at the places left), and a self-paced course has no places to run out
export const MAX_PLACES = 500
// the most lines one quote reads (a basket is a handful; this keeps one request small)
export const MAX_LINES = 50

const line = z
  .object({
    cohortId: z.string().uuid().optional(), // a date
    courseId: z.number().int().positive().optional(), // or a provider course's self-paced option
    package: z.string().trim().min(1).max(60).optional(), // the package chosen (its name, any case), on a date or course sold in packages
    quantity: z.number().int('Enter a whole number of places.').min(1, 'Book at least 1 place.').max(MAX_PLACES, `Book ${MAX_PLACES} places or fewer.`),
  })
  .refine((l) => Boolean(l.cohortId) !== Boolean(l.courseId), { message: 'Each line is a date or a self-paced course.' })
export const quoteInput = z.object({ lines: z.array(line).max(MAX_LINES, `A basket can hold up to ${MAX_LINES} lines.`) })
export type QuoteLineInput = z.infer<typeof line>

// ---- what the sums read ----------------------------------------------------------------------------------------------------------
type Course = { title: string; provider: string; providerSlug: string }
export type QuoteDate = DateState & Course & { pricePence: number; wasPricePence: number | null; tiers: Tier[] | null; booked: number }
export type QuoteSelfPaced = Course & { id: number; open: boolean; offered: boolean; closed: boolean; methodName: string | null; pricePence: number | null; tiers: Tier[] | null }
export type QuoteData = { today: string; dates: Map<string, QuoteDate>; selfPaced: Map<number, QuoteSelfPaced>; included: Map<number, IncludedCourse> }

/** Everything the lines need, read from the database. */
export async function loadQuote(db: Writer, lines: QuoteLineInput[]): Promise<QuoteData> {
  const cohortIds = [...new Set(lines.flatMap((l) => (l.cohortId ? [l.cohortId] : [])))]
  const courseIds = [...new Set(lines.flatMap((l) => (l.courseId ? [l.courseId] : [])))]
  const [dateRows, courseRows, booked] = await Promise.all([
    cohortIds.length
      ? db.execute<DateState & { title: string; provider: string; provider_slug: string; price_pence: number; was_price_pence: number | null; tiers: Tier[] | null }>(sql`
          select ${DATE_STATE}, c.title, o.name provider, o.slug provider_slug, k.price_pence, k.was_price_pence, p.tiers
          from ${DATE_FROM} left join public.price_plans p on p.id = k.plan_id
          where k.id in (${sql.join(cohortIds.map((id) => sql`${id}::uuid`), sql`, `)})`)
      : [],
    courseIds.length
      ? db.execute<{ id: number; title: string; provider: string; provider_slug: string; open: boolean; offered: boolean; closed: boolean; method_name: string | null; price_pence: number | null; tiers: Tier[] | null }>(sql`
          select c.id, c.title, o.name provider, o.slug provider_slug, (c.status = 'live' and o.status = 'active') open,
                 'self-paced' = any(c.methods) offered, 'self-paced' = any(c.closed_methods) closed,
                 (select name from public.delivery_methods where slug = 'self-paced') method_name, c.price_pence, p.tiers
          from public.courses c join public.organisations o on o.id = c.organisation_id left join public.price_plans p on p.id = c.plan_id
          where c.kind = 'provider' and c.id in (${sql.join(courseIds.map((id) => sql`${id}`), sql`, `)})`)
      : [],
    placesBookedOn(db, cohortIds),
  ])
  const included = await includedCourses(db, includedIds([...dateRows.map((d) => d.tiers), ...courseRows.map((c) => c.tiers)]))
  return {
    today: ukToday(),
    dates: new Map(
      dateRows.map((d) => [d.id, { ...d, providerSlug: d.provider_slug, pricePence: d.price_pence, wasPricePence: d.was_price_pence, booked: booked.get(d.id) ?? 0 }]),
    ),
    selfPaced: new Map(
      courseRows.map((c) => [c.id, { id: c.id, title: c.title, provider: c.provider, providerSlug: c.provider_slug, open: c.open, offered: c.offered, closed: c.closed, methodName: c.method_name, pricePence: c.price_pence, tiers: c.tiers }]),
    ),
    included,
  }
}

// ---- the sums --------------------------------------------------------------------------------------------------------------------
export type QuoteLine = {
  cohortId: string | null
  courseId: number | null // the provider course (a date's, or the self-paced one)
  title: string | null
  provider: string | null
  providerSlug: string | null
  method: string | null // classroom, live-online or self-paced
  startsOn: string | null
  endsOn: string | null
  packageName: string | null // the package as its plan names it
  quantity: number
  unitPence: number | null // what one place costs (null when the line can't say: not found, or a package to choose)
  wasPence: number | null // the price before its saving (the date's was-price, or the package's price plus its "Save £")
  totalPence: number | null // unit × places, for a line that can be bought
  placesLeft: number | null // on its date (null for self-paced, which has no places to run out)
  problem: string | null // why it can't be bought, in the learner's words
}
export type Quote = { lines: QuoteLine[]; subtotalPence: number; totalPence: number; ready: boolean }

// the learner's words for a date that can't be sold (lib/bookings.mts dateProblem)
const DATE_WORDS: Record<DateProblem, (method: string) => string> = {
  cancelled: () => 'This date has been cancelled.',
  finished: () => 'This date has already finished.',
  started: () => 'This date has already started.',
  course_closed: () => 'This course isn’t taking bookings at the moment.',
  bookings_off: () => 'This date isn’t taking bookings.',
  option_closed: (method) => `${method} isn’t taking bookings on this course.`,
}
const PACKAGE_WORDS = {
  choose: 'Choose a package.',
  gone: 'This package is no longer offered. Choose a package.',
  flat: 'This is no longer sold in packages. Remove it and add it again.',
  dated: 'This package can’t be booked online yet.',
}
const NO_PLACES = 'No places left'

type Price = { unitPence: number; wasPence: number | null; packageName: string | null } | { problem: string }
// the price of one place: the package chosen on a plan (Tiered), or the date's or course's own (Flat)
function priceOf(tiers: Tier[] | null, own: { pricePence: number | null; wasPricePence: number | null }, chosen: string | undefined, included: Map<number, IncludedCourse>): Price {
  if (tiers?.length) {
    if (!chosen) return { problem: PACKAGE_WORDS.choose }
    const tier = tiers.find((t) => t.name.trim().toLowerCase() === chosen.trim().toLowerCase())
    if (!tier) return { problem: PACKAGE_WORDS.gone }
    // a package that includes a course taught on dates needs that course's date too (M4-51); until then, as the course page says
    if ((tier.courses ?? []).some((id) => included.get(id)?.dated)) return { problem: PACKAGE_WORDS.dated }
    return { unitPence: tier.pricePence, wasPence: tier.savePence ? tier.pricePence + tier.savePence : null, packageName: tier.name }
  }
  if (chosen) return { problem: PACKAGE_WORDS.flat }
  if (own.pricePence === null) return { problem: 'This course can’t be booked at the moment.' }
  return { unitPence: own.pricePence, wasPence: own.wasPricePence, packageName: null }
}

/** The quote for these lines, from what loadQuote read. */
export function priceQuote(input: QuoteLineInput[], data: QuoteData): Quote {
  const lines: QuoteLine[] = input.map((l) => {
    const base: QuoteLine = { cohortId: l.cohortId ?? null, courseId: l.courseId ?? null, title: null, provider: null, providerSlug: null, method: null, startsOn: null, endsOn: null, packageName: null, quantity: l.quantity, unitPence: null, wasPence: null, totalPence: null, placesLeft: null, problem: null }
    if (l.cohortId) {
      const d = data.dates.get(l.cohortId)
      if (!d) return { ...base, problem: 'This date is no longer available.' }
      const known = { ...base, courseId: d.course_id, title: d.title, provider: d.provider, providerSlug: d.providerSlug, method: d.method, startsOn: d.starts_on, endsOn: d.ends_on, placesLeft: Math.max(0, d.capacity - d.booked) }
      const problem = dateProblem(d, data.today)
      if (problem) return { ...known, problem: DATE_WORDS[problem](d.method_name ?? d.method) }
      const price = priceOf(d.tiers, d, l.package, data.included)
      return 'problem' in price ? { ...known, problem: price.problem } : { ...known, ...price }
    }
    const c = data.selfPaced.get(l.courseId!)
    if (!c) return { ...base, problem: 'This course is no longer available.' }
    const known = { ...base, title: c.title, provider: c.provider, providerSlug: c.providerSlug, method: 'self-paced' }
    if (!c.open) return { ...known, problem: DATE_WORDS.course_closed('') }
    if (!c.offered) return { ...known, problem: 'This course isn’t offered self-paced any more.' }
    if (c.closed) return { ...known, problem: DATE_WORDS.option_closed(c.methodName ?? 'Self-paced') }
    const price = priceOf(c.tiers, { pricePence: c.pricePence, wasPricePence: null }, l.package, data.included)
    return 'problem' in price ? { ...known, problem: price.problem } : { ...known, ...price }
  })

  // places: everything the basket books on one date is counted together (two packages on one date take places from the same
  // date), and every line on a date that can't hold them all says so
  const wanted = new Map<string, number>()
  for (const l of lines) if (l.cohortId && !l.problem) wanted.set(l.cohortId, (wanted.get(l.cohortId) ?? 0) + l.quantity)
  for (const l of lines) {
    if (!l.cohortId || l.problem) continue
    const left = l.placesLeft ?? 0
    const asked = wanted.get(l.cohortId)!
    if (asked <= left) continue
    l.problem = left === 0
      ? NO_PLACES
      : `Only ${left} ${left === 1 ? 'place is' : 'places are'} left on this date${asked > l.quantity ? `, and your basket has ${asked} on it` : ''}.`
  }

  for (const l of lines) if (!l.problem && l.unitPence !== null) l.totalPence = l.unitPence * l.quantity
  const subtotalPence = lines.reduce((sum, l) => sum + (l.totalPence ?? 0), 0)
  return { lines, subtotalPence, totalPence: subtotalPence, ready: lines.length > 0 && lines.every((l) => !l.problem) }
}

/** The quote for these lines, read from the database now. */
export async function quote(db: Writer, lines: QuoteLineInput[]): Promise<Quote> {
  return priceQuote(lines, await loadQuote(db, lines))
}
