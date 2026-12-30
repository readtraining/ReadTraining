import { z } from 'zod'

import { sql } from '@readtraining/db'

import { DATE_FROM, DATE_STATE, dateProblem, placesBookedOn, placesHeldOn, type DateProblem, type DateState } from '../../lib/bookings.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { vatIn } from '../../lib/money.mjs'
import { learnerSkillSaver, loadSkillSaver } from '../../lib/skillSaver.mjs'
import { ukToday } from '../provider/courses.mjs'
import { fees } from '../admin/money.mjs'
import { includedCourses, includedIds, siaCourse, type IncludedCourse, type Tier } from '../provider/plans.mjs'
import { couponHoldsSql, couponState, type CouponState } from './couponUses.mjs'
import { payLaterOf, type PayLater } from './payLater.mjs'

type Writer = typeof Db | Parameters<Parameters<typeof Db.transaction>[0]>[0]

// The checkout's price quote (checkout.quote; the checkout, M4-26, will work it out again under the dates' locks before payment). The
// browser sends only what it wants to buy: a date (or a self-paced course), the package chosen and the places, and the coupon
// code typed. Every price and discount comes from the database, so a price changed in the browser (the basket in localStorage)
// changes nothing.
// Two parts: loadQuote reads what the lines need from the database; priceQuote does the sums from that alone (no database), so
// it is checked with fixed numbers (quote.test.mts).
// A line that can't be bought says why and is left out of the totals; the quote is `ready` only when every line can be bought.
// A coupon that can't be used says why and takes nothing off; it never stops the basket being bought.
// VAT is never added: each line says how much of its price is VAT (lib/money.mts vatIn), for a VAT-registered provider only.
// Skill Saver (M4-50): a signed-in learner's level discount comes off each line whose course is in Skill Saver (lib/skillSaver.mts
// works out the level from their real completed courses; nothing the browser sends can raise it). A coupon and Skill Saver never
// both come off one line: each line gets whichever takes more off. A percentage coupon is compared line by line; a fixed amount is
// shared across the lines it covers, and where Skill Saver takes more off a line, that line keeps Skill Saver and the coupon's
// amount is shared again across its other lines, so none of it is lost needlessly. Read Training pays for both, so VAT stays on the
// full price.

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
    // how many of the line's learners answered "I need a first aid course" (an SIA classroom line; the checkout counts it from each
    // learner's answer): each is charged the course's own first aid price. Never a price: the server reads that.
    firstAidNeed: z.number().int().min(0).max(MAX_PLACES).optional(),
  })
  .refine((l) => Boolean(l.cohortId) !== Boolean(l.courseId), { message: 'Each line is a date or a self-paced course.' })
export const quoteInput = z.object({
  lines: z.array(line).max(MAX_LINES, `A basket can hold up to ${MAX_LINES} lines.`),
  coupon: z.string().max(40).nullish(), // the code as typed: any case, spaces around it ignored
  // the asker's own payment attempt still being paid, as the SHA-256 of its key (M4-32): its held places aren't counted against it
  own: z.string().regex(/^[0-9a-f]{64}$/).nullish(),
})
export type QuoteLineInput = z.infer<typeof line>
// what first aid bought for a learner is called on the order, receipts and emails (one name, whatever the provider's own course is called)
export const FIRST_AID_NAME = 'Emergency First Aid at Work'

/** A typed coupon code as coupons store it (capitals, no spaces around it), or null for none. */
export const couponCode = (typed: string | null | undefined) => typed?.trim().toUpperCase() || null
// the shape every coupon code has (admin.coupons, and the database's coupons_code_format): anything else can't be one
const CODE_FORMAT = /^[A-Z0-9][A-Z0-9-]{2,29}$/

// ---- what the sums read ----------------------------------------------------------------------------------------------------------
// the provider course behind a line: for a coupon that names courses or categories, its number and its shared page's, and the
// category each is filed under (a coupon may name either, an admin picking from the catalogue); for VAT, whether its provider
// is VAT registered
type Course = { title: string; provider: string; providerSlug: string; pageId: number | null; category: string | null; pageCategory: string | null; vatRegistered: boolean; skillSaver: boolean; sia?: boolean; firstAidPence?: number | null }
// a date's days and times (cohorts.sessions) and its venue, as the course page shows them: the basket shows the date as it is now
// (QA M4-16 #4: a provider may change a date nobody has booked)
export type DateSession = { date: string; end: string; from: string; to: string }
export type DateVenue = { name: string; street: string | null; city: string | null; postcode: string | null }
export type QuoteDate = DateState & Course & { pricePence: number; wasPricePence: number | null; tiers: Tier[] | null; booked: number; held?: number; linkHeld?: number; sessions?: DateSession[]; venue?: DateVenue | null }
export type QuoteSelfPaced = Course & { id: number; open: boolean; offered: boolean; closed: boolean; methodName: string | null; pricePence: number | null; tiers: Tier[] | null }
export type QuoteCoupon = {
  code: string
  kind: 'percent' | 'amount'
  value: number // whole percent (1-100) or pence
  scope: 'all' | 'categories' | 'courses'
  categories: string[]
  courses: number[]
  active: boolean
  started: boolean // its first day has come (or it has none)
  ended: boolean // its last day has passed
  id: string
  state: CouponState // its uses against its limit (couponUses.mts): free, free once Pay ends a walked-away booking, in use, used up
}
export type QuoteData = {
  today: string
  dates: Map<string, QuoteDate>
  selfPaced: Map<number, QuoteSelfPaced>
  included: Map<number, IncludedCourse>
  coupon: QuoteCoupon | null // the coupon with the code typed, if there is one
  saverOn: boolean // the Skill Saver programme is on (Admin › Financial settings)
  saverStart: number // Level 1's discount: what signing in alone gives (0 means nothing until a learner has a higher level)
  saver: { level: number; percent: number } | null // the signed-in learner's level and its discount (null signed out, or the programme off)
  payLater?: PayLater // Klarna as the settings have it (M4-52; payLater.mts)
}

// a line's course: its title, provider and the facts a coupon checks
const COURSE = sql`c.title, o.name provider, o.slug provider_slug, o.vat_registered, c.skill_saver, c.parent_id page_id,
  (select g.slug from public.categories g where g.id = c.category_id) category,
  (select g.slug from public.courses p join public.categories g on g.id = p.category_id where p.id = c.parent_id) page_category,
  coalesce(${siaCourse('c')}, false) sia, c.first_aid_pence`
type CourseRow = { title: string; provider: string; provider_slug: string; vat_registered: boolean; skill_saver: boolean; page_id: number | null; category: string | null; page_category: string | null; sia: boolean; first_aid_pence: number | null }
const course = (r: CourseRow): Course => ({ title: r.title, provider: r.provider, providerSlug: r.provider_slug, pageId: r.page_id, category: r.category, pageCategory: r.page_category, vatRegistered: r.vat_registered, skillSaver: r.skill_saver, sia: Boolean(r.sia), firstAidPence: r.first_aid_pence })

/** Everything the lines, the coupon code and Skill Saver need, read from the database; `learner` is the signed-in person, if any. */
export async function loadQuote(db: Writer, lines: QuoteLineInput[], code: string | null = null, learner: string | null = null, own: string | null = null): Promise<QuoteData> {
  const cohortIds = [...new Set(lines.flatMap((l) => (l.cohortId ? [l.cohortId] : [])))]
  const courseIds = [...new Set(lines.flatMap((l) => (l.courseId ? [l.courseId] : [])))]
  const [dateRows, courseRows, booked, held, couponRows] = await Promise.all([
    cohortIds.length
      ? db.execute<DateState & CourseRow & { price_pence: number; was_price_pence: number | null; tiers: Tier[] | null; sessions: DateSession[]; venue_name: string | null; venue_street: string | null; venue_city: string | null; venue_postcode: string | null }>(sql`
          select ${DATE_STATE}, ${COURSE}, k.price_pence, k.was_price_pence, p.tiers, k.sessions, v.name venue_name, v.street venue_street, v.city venue_city, v.postcode venue_postcode
          from ${DATE_FROM} left join public.price_plans p on p.id = k.plan_id left join public.venues v on v.id = k.venue_id
          where k.id in (${sql.join(cohortIds.map((id) => sql`${id}::uuid`), sql`, `)})`)
      : [],
    courseIds.length
      ? db.execute<CourseRow & { id: number; open: boolean; offered: boolean; closed: boolean; method_name: string | null; price_pence: number | null; tiers: Tier[] | null }>(sql`
          select c.id, ${COURSE}, (c.status = 'live' and o.status = 'active') open,
                 'self-paced' = any(c.methods) offered, 'self-paced' = any(c.closed_methods) closed,
                 (select name from public.delivery_methods where slug = 'self-paced') method_name, c.price_pence, p.tiers
          from public.courses c join public.organisations o on o.id = c.organisation_id left join public.price_plans p on p.id = c.plan_id
          where c.kind = 'provider' and c.id in (${sql.join(courseIds.map((id) => sql`${id}`), sql`, `)})`)
      : [],
    placesBookedOn(db, cohortIds),
    placesHeldOn(db, cohortIds, own),
    code && CODE_FORMAT.test(code)
      ? db.execute<{ id: string; code: string; kind: 'percent' | 'amount'; value: number; scope: 'all' | 'categories' | 'courses'; categories: string[]; courses: number[]; active: boolean; started: boolean; ended: boolean; usage_limit: number | null; used: number; reserved: number; releasable: number }>(sql`
          select id, code, kind, value, scope, categories, courses, active,
                 (starts_at is null or starts_at <= now()) started, (ends_at is not null and ends_at <= now()) ended, usage_limit, used,
                 ${couponHoldsSql(sql`coupons.id`, 'reserved', own)} reserved, ${couponHoldsSql(sql`coupons.id`, 'releasable', own)} releasable
          from public.coupons where code = ${code}`)
      : [],
  ])
  const included = await includedCourses(db, includedIds([...dateRows.map((d) => d.tiers), ...courseRows.map((c) => c.tiers)]))
  const [c] = couponRows
  const today = ukToday()
  const settings = await loadSkillSaver(db)
  const status = settings.on && learner ? await learnerSkillSaver(db, learner, settings, today) : null
  const payLater = payLaterOf(await fees(db))
  return {
    today,
    payLater,
    saverOn: settings.on,
    saverStart: settings.levels[0].percent,
    saver: status ? { level: status.level, percent: status.percent } : null,
    dates: new Map(
      dateRows.map((d) => [d.id, { ...d, ...course(d), pricePence: d.price_pence, wasPricePence: d.was_price_pence, booked: (booked.get(d.id) ?? 0) - (held.get(d.id)?.own ?? 0), held: (held.get(d.id)?.held ?? 0) - (held.get(d.id)?.own ?? 0), linkHeld: held.get(d.id)?.link ?? 0, venue: d.venue_name ? { name: d.venue_name, street: d.venue_street, city: d.venue_city, postcode: d.venue_postcode } : null }]),
    ),
    selfPaced: new Map(
      courseRows.map((r) => [r.id, { ...course(r), id: r.id, open: r.open, offered: r.offered, closed: r.closed, methodName: r.method_name, pricePence: r.price_pence, tiers: r.tiers }]),
    ),
    included,
    coupon: c ? { code: c.code, kind: c.kind, value: c.value, scope: c.scope, categories: c.categories, courses: c.courses.map(Number), active: c.active, started: c.started, ended: c.ended, id: c.id, state: couponState({ limit: c.usage_limit, used: c.used, reserved: c.reserved, releasable: c.releasable }) } : null,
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
  sessions: DateSession[] | null // a date's days and times now (null: self-paced, or a course not on sale)
  venue: DateVenue | null // a classroom date's venue now
  packageName: string | null // the package as its plan names it
  // the other courses the package includes (M4-51): `dated` ones are arranged with the learner by the provider after booking
  includes: { id: number; name: string; dated: boolean }[] | null
  // each learner on this line answers the SIA first aid question (have a valid Emergency First Aid at Work certificate, or need
  // one): an SIA licence course taught in a classroom whose package doesn't include first aid (decided 12 Dec 2026; the same rule
  // as the basket's firstAidFor, now the server's, so Pay can't skip it)
  firstAid: boolean
  // the provider's first aid price per learner on a line that asks (null: it asks, but the provider doesn't sell first aid, so the
  // learner gets it elsewhere before the course; also null on a line that doesn't ask), how many learners need it (as sent, at most
  // the places) and what they cost in all (part of totalPence; discounts never come off it)
  firstAidPence: number | null
  firstAidNeed: number
  extrasPence: number
  quantity: number
  unitPence: number | null // what one place costs (null when the line can't say: not found, or a package to choose)
  wasPence: number | null // the price before its saving (the date's was-price, or the package's price plus its "Save £")
  totalPence: number | null // unit × places plus extrasPence, for a line that can be bought (before any coupon)
  vatPence: number // how much of totalPence is VAT: the provider's, when it is VAT registered (0 otherwise, and for a line that can't be bought)
  vatPaidPence: number // how much of what the learner pays for this line (after the coupon or Skill Saver) is VAT, for the basket
  discountPence: number // what the coupon takes off this line (0 without one)
  skillSaver: boolean // the course is in Skill Saver (shown with its badge; the discount needs a signed-in learner)
  saverPence: number // what Skill Saver takes off this line (0 when the coupon takes more off it, signed out, or not in Skill Saver)
  placesLeft: number | null // on its date (null for self-paced, which has no places to run out)
  problem: string | null // why it can't be bought, in the learner's words
}
// the coupon as the basket shows it: the code, what it takes off in all, or why it takes nothing off
// `kind` says what the problem is, for the basket: a code that can't be used at all ('invalid', 'expired', 'limit': too many tries, or
// 'in_use': its last use is reserved by someone still paying) is refused at the box; one that is real but takes nothing off this basket ('elsewhere': not for these courses; 'saver': Skill Saver
// saves more; 'unavailable': it covers only courses that can't be booked right now) stays applied with its reason, and starts taking
// money off when the basket changes
export type CouponProblem = 'invalid' | 'expired' | 'elsewhere' | 'saver' | 'unavailable' | 'limit' | 'in_use'
export type QuoteCouponResult = { code: string; discountPence: number; problem: string | null; kind: CouponProblem | null }
// the learner's Skill Saver discount as the basket shows it: their level, its percentage and what it takes off in all
export type QuoteSaver = { level: number; percent: number; discountPence: number }
// VAT, two figures (prices already include it; nothing is added): vatPence is the VAT inside the lines' full prices, the providers'
// figure for the money records (Read Training pays every discount, so the provider is paid, and owes VAT on, the full price);
// vatPaidPence is the VAT inside what the learner pays, for the basket's "Includes VAT" line (shown only when above 0), so a
// learner who pays £0 is never told their £0 includes VAT.
// discountPence is the coupon's, saver Skill Saver's; totalPence takes off both. saverSignIn: a signed-out visitor has a line
// in Skill Saver that can be bought, so the basket asks them to log in, worded by `percent` (what signing in alone gives: above 0
// "Log in to get your Skill Saver discount"; 0, only learners with a level get one, "Have a Skill Saver level? Log in").
// `payLater`: Klarna's range when it is offered (M4-52: the basket's pay-later note and the checkout's payment form read it; whether
// a booking can use it is what the learner pays falling in it, after any wallet credit)
export type Quote = { lines: QuoteLine[]; subtotalPence: number; discountPence: number; saver: QuoteSaver | null; totalPence: number; vatPence: number; vatPaidPence: number; coupon: QuoteCouponResult | null; saverSignIn: { percent: number } | null; payLater: PayLater; ready: boolean }

// the learner's words for a date that can't be sold (lib/bookings.mts dateProblem)
const DATE_WORDS: Record<DateProblem, (method: string) => string> = {
  cancelled: () => 'This date has been cancelled.',
  finished: () => 'This date has already finished.',
  started: () => 'This date has already started.',
  course_closed: () => 'This course isn’t taking bookings at the moment.',
  bookings_off: () => 'This date isn’t taking bookings.',
  option_closed: (method) => `${method} isn’t taking bookings on this course.`,
}
export const PACKAGE_WORDS = {
  choose: 'Choose a package.',
  gone: 'This package is no longer offered. Choose a package.',
  flat: 'This is no longer sold in packages. Remove it and add it again.',
  // an SIA licence course's package including first aid not taught in a classroom (plan B11; the plan's save refuses it too)
  siaFirstAid: 'This package can’t be booked: an SIA licence needs first aid taken in a classroom. Choose another package.',
}
const NO_PLACES = 'No places left'
// the last places held by someone paying now, not sold: they come back if that payment isn't finished within its hold (M4-32)
const HELD_PLACES = 'No places left right now. Someone is paying for the last place; if they don’t finish, it frees up within 15 minutes.'
// the last places held by a payment link (M5-38): until it is paid or the link ends, which can be up to a day
const LINK_HELD_PLACES = 'No places left right now. The last places are held for a customer paying by payment link; they free up if the link ends unpaid.'
// a coupon that can't be used: one that doesn't exist, is turned off or hasn't started yet isn't valid; one past its last day or
// used up has expired; one for other courses doesn't apply
export const COUPON_WORDS = {
  invalid: 'This code isn’t valid.',
  expired: 'This code has expired.',
  // "this booking": the courses ticked to book now (a course left unticked in the basket isn't in it)
  elsewhere: 'This code doesn’t apply to the courses in this booking.',
  saverBetter: 'Your Skill Saver discount saves you more on these courses.',
  unavailable: 'This code applies only to courses that can’t be booked right now.',
  // its last use is reserved by a booking still being paid for (its hold, or the hour after it); free again if that isn't finished
  inUse: 'This code is being used in another booking that is still being paid for. Try again in about an hour.',
}

type Price = { unitPence: number; wasPence: number | null; packageName: string | null; includes: QuoteLine['includes']; firstAidIncluded: boolean } | { problem: string }
// the price of one place: the package chosen on a plan (Tiered), or the date's or course's own (Flat)
// a date's or self-paced course's price and package, by the provider's plan; also used by our team's booking (admin/money.mts book),
// so a package, what it includes and whether first aid is asked come out the same however the booking is made
export function priceOf(tiers: Tier[] | null, own: { pricePence: number | null; wasPricePence: number | null; sia?: boolean }, chosen: string | undefined, included: Map<number, IncludedCourse>): Price {
  if (tiers?.length) {
    if (!chosen) return { problem: PACKAGE_WORDS.choose }
    const tier = tiers.find((t) => t.name.trim().toLowerCase() === chosen.trim().toLowerCase())
    if (!tier) return { problem: PACKAGE_WORDS.gone }
    // a package that includes another course is booked as it is; a course of it taught on dates is arranged with the learner by the
    // provider afterwards (M4-51, plan B11), never chosen here. An SIA licence course's first aid must be taught in a classroom.
    const inc = (tier.courses ?? []).map((id) => included.get(id)).filter((c): c is IncludedCourse => Boolean(c))
    if (own.sia && inc.some((c) => c.firstAid && !c.classroom)) return { problem: PACKAGE_WORDS.siaFirstAid }
    return { firstAidIncluded: Boolean(tier.firstAid) || inc.some((c) => c.firstAid), unitPence: tier.pricePence, wasPence: tier.savePence ? tier.pricePence + tier.savePence : null, packageName: tier.name, includes: inc.length ? inc.map((c) => ({ id: c.id, name: c.name, dated: c.dated })) : null }
  }
  if (chosen) return { problem: PACKAGE_WORDS.flat }
  if (own.pricePence === null) return { problem: 'This course can’t be booked at the moment.' }
  return { unitPence: own.pricePence, wasPence: own.wasPricePence, packageName: null, includes: null, firstAidIncluded: false }
}

// does the coupon cover this course? All courses; the categories it names (the course's own or its shared page's); or the
// course numbers it names (the course's own or its shared page's: an admin may enter a shared page's number)
function covers(c: QuoteCoupon, course: Course & { id: number }): boolean {
  if (c.scope === 'all') return true
  if (c.scope === 'categories') return [course.category, course.pageCategory].some((g) => g !== null && c.categories.includes(g))
  return [course.id, course.pageId].some((id) => id !== null && c.courses.includes(id))
}

/**
 * A fixed amount shared across lines in proportion to their totals, in whole pence, adding up exactly to `amount` (at most their
 * sum): each line gets its share rounded down, then the pence left over go one each to the lines that lost most in the rounding
 * (the earlier line on a tie). No line gets more than its own total. Counted in BigInt, as amount × total can pass 2^53.
 */
export function shareOut(amount: number, totals: number[]): number[] {
  const sum = totals.reduce((s, t) => s + t, 0)
  if (sum <= 0 || amount <= 0) return totals.map(() => 0)
  const a = BigInt(Math.min(amount, sum))
  const s = BigInt(sum)
  const parts = totals.map((t, i) => ({ i, share: (a * BigInt(t)) / s, rest: (a * BigInt(t)) % s }))
  let left = Number(a - parts.reduce((x, p) => x + p.share, 0n))
  for (const p of [...parts].sort((x, y) => (y.rest > x.rest ? 1 : y.rest < x.rest ? -1 : x.i - y.i))) {
    if (left <= 0) break
    p.share += 1n
    left -= 1
  }
  return parts.map((p) => Number(p.share))
}

/** The quote for these lines, from what loadQuote read; `code` is the coupon code typed (couponCode), or null.
 *  `startedOk`: a date already under way can be sold (an order taken by hand, M5-36: the provider or our team decides who joins
 *  late, with a 30-minute payment link); the public quote and the checkout never pass it, so learners can't book one. */
export function priceQuote(input: QuoteLineInput[], data: QuoteData, code: string | null = null, { startedOk = false } = {}): Quote {
  const courses: ((Course & { id: number }) | null)[] = []
  const lines: QuoteLine[] = input.map((l) => {
    const base: QuoteLine = { cohortId: l.cohortId ?? null, courseId: l.courseId ?? null, title: null, provider: null, providerSlug: null, method: null, startsOn: null, endsOn: null, sessions: null, venue: null, packageName: null, includes: null, firstAid: false, firstAidPence: null, firstAidNeed: 0, extrasPence: 0, quantity: l.quantity, unitPence: null, wasPence: null, totalPence: null, vatPence: 0, vatPaidPence: 0, discountPence: 0, skillSaver: false, saverPence: 0, placesLeft: null, problem: null }
    // a course that isn't on sale (a draft, one in review or paused, or its provider not active) gives its reason and nothing else:
    // never its title, provider or dates, which anyone could otherwise read by trying course numbers one by one
    if (l.cohortId) {
      const d = data.dates.get(l.cohortId)
      courses.push(d?.course_open ? { ...d, id: d.course_id } : null)
      if (!d) return { ...base, problem: 'This date is no longer available.' }
      if (!d.course_open) return { ...base, problem: DATE_WORDS.course_closed('') }
      const known = { ...base, courseId: d.course_id, title: d.title, provider: d.provider, providerSlug: d.providerSlug, method: d.method, startsOn: d.starts_on, endsOn: d.ends_on, sessions: d.sessions ?? null, venue: d.venue ?? null, skillSaver: data.saverOn && d.skillSaver, placesLeft: Math.max(0, d.capacity - d.booked) }
      const problem = dateProblem(d, data.today, { startedOk })
      if (problem) return { ...known, problem: DATE_WORDS[problem](d.method_name ?? d.method) }
      const price = priceOf(d.tiers, d, l.package, data.included)
      if ('problem' in price) return { ...known, problem: price.problem }
      const { firstAidIncluded, ...priced } = price
      const asks = d.method === 'classroom' && Boolean(d.sia) && !firstAidIncluded
      const firstAidPence = asks ? (d.firstAidPence ?? null) : null
      const firstAidNeed = asks ? Math.min(l.firstAidNeed ?? 0, l.quantity) : 0
      return { ...known, ...priced, firstAid: asks, firstAidPence, firstAidNeed, extrasPence: firstAidPence ? firstAidPence * firstAidNeed : 0 }
    }
    const c = data.selfPaced.get(l.courseId!)
    courses.push(c?.open ? c : null)
    if (!c) return { ...base, problem: 'This course is no longer available.' }
    if (!c.open) return { ...base, problem: DATE_WORDS.course_closed('') }
    const known = { ...base, title: c.title, provider: c.provider, providerSlug: c.providerSlug, method: 'self-paced', skillSaver: data.saverOn && c.skillSaver }
    if (!c.offered) return { ...known, problem: 'This course isn’t offered self-paced any more.' }
    if (c.closed) return { ...known, problem: DATE_WORDS.option_closed(c.methodName ?? 'Self-paced') }
    const price = priceOf(c.tiers, { pricePence: c.pricePence, wasPricePence: null, sia: c.sia }, l.package, data.included)
    if ('problem' in price) return { ...known, problem: price.problem }
    const { firstAidIncluded: _included, ...priced } = price
    return { ...known, ...priced }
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
      ? ((data.dates.get(l.cohortId)?.held ?? 0) > 0 ? ((data.dates.get(l.cohortId)?.held ?? 0) <= (data.dates.get(l.cohortId)?.linkHeld ?? 0) ? LINK_HELD_PLACES : HELD_PLACES) : NO_PLACES)
      : `Only ${left} ${left === 1 ? 'place is' : 'places are'} left on this date${asked > l.quantity ? `, and your basket has ${asked} on it` : ''}.`
  }

  // the VAT inside each line: on its full price, as the provider is paid that even when Read Training pays a discount
  lines.forEach((l, i) => {
    if (l.problem || l.unitPence === null) return
    l.totalPence = l.unitPence * l.quantity + l.extrasPence
    l.vatPence = courses[i]?.vatRegistered ? vatIn(l.totalPence) : 0
  })
  const subtotalPence = lines.reduce((sum, l) => sum + (l.totalPence ?? 0), 0)
  const buyable = (l: QuoteLine) => !l.problem && Boolean(l.totalPence)
  // the places' part of a line: every discount comes off this only, never off first aid (decided 14 Dec 2026)
  const places = (l: QuoteLine) => l.totalPence! - l.extrasPence

  // Skill Saver: the signed-in learner's percentage off each line in it that can be bought
  const saver = data.saver
  if (saver) for (const l of lines) if (l.skillSaver && buyable(l)) l.saverPence = Math.round((places(l) * saver.percent) / 100)

  // the coupon: checked, then taken off the lines it covers that can be bought (a percentage off each line; a fixed amount once
  // for the basket, shared across them and never more than they cost), except a line where Skill Saver takes off more
  let coupon: QuoteCouponResult | null = null
  if (code) {
    const c = data.coupon
    const covered = c ? lines.flatMap((l, i) => (courses[i] && covers(c, courses[i]!) ? [l] : [])) : []
    // a use reserved by a booking walked away from ('release') counts as free: Pay ends that booking first (start.mts)
    let kind: CouponProblem | null = !c || !c.active || !c.started ? 'invalid' : c.ended || c.state === 'used_up' ? 'expired' : c.state === 'in_use' ? 'in_use' : !covered.length ? 'elsewhere' : null
    if (c && !kind) {
      let taken = covered.filter(buyable)
      const offs = (on: QuoteLine[]) => (c.kind === 'percent' ? on.map((l) => Math.round((places(l) * c.value) / 100)) : shareOut(c.value, on.map(places)))
      // while Skill Saver takes off as much or more than the coupon on some line, that line keeps Skill Saver: drop ONE such line (the
      // one Skill Saver wins by most; the later one on a tie) and share the coupon again across the rest, as a fixed amount grows on
      // each line that is left. One at a time, so none of the coupon is lost needlessly: 3 lines at £150, 15% Skill Saver (£22.50
      // each) and £40 off: shares of £13.33 all lose, but £40 on one line beats its £22.50.
      for (;;) {
        const off = offs(taken)
        let drop = -1
        taken.forEach((l, i) => {
          if (off[i] <= l.saverPence && (drop < 0 || l.saverPence - off[i] >= taken[drop].saverPence - off[drop])) drop = i
        })
        if (drop < 0) {
          taken.forEach((l, i) => {
            l.discountPence = off[i]
            l.saverPence = 0
          })
          break
        }
        taken = taken.filter((_, i) => i !== drop)
      }
      if (!taken.length) kind = covered.some((l) => buyable(l) && l.saverPence > 0) ? 'saver' : !covered.some(buyable) ? 'unavailable' : null
    }
    const words = { invalid: COUPON_WORDS.invalid, expired: COUPON_WORDS.expired, elsewhere: COUPON_WORDS.elsewhere, saver: COUPON_WORDS.saverBetter, unavailable: COUPON_WORDS.unavailable, in_use: COUPON_WORDS.inUse }
    coupon = { code, discountPence: lines.reduce((sum, l) => sum + l.discountPence, 0), problem: kind ? words[kind] : null, kind }
  }
  const discountPence = coupon?.discountPence ?? 0
  const saverPence = lines.reduce((sum, l) => sum + l.saverPence, 0)
  // the VAT inside what the learner pays for each line, once the coupon or Skill Saver has come off it
  lines.forEach((l) => {
    if (l.vatPence) l.vatPaidPence = vatIn(l.totalPence! - l.discountPence - l.saverPence)
  })
  const vatPence = lines.reduce((sum, l) => sum + l.vatPence, 0)
  const vatPaidPence = lines.reduce((sum, l) => sum + l.vatPaidPence, 0)
  return {
    lines,
    subtotalPence,
    discountPence,
    saver: saver && saverPence > 0 ? { level: saver.level, percent: saver.percent, discountPence: saverPence } : null,
    totalPence: subtotalPence - discountPence - saverPence,
    vatPence,
    vatPaidPence,
    coupon,
    saverSignIn: data.saverOn && !saver && lines.some((l) => l.skillSaver && buyable(l)) ? { percent: data.saverStart } : null,
    payLater: data.payLater ?? null,
    ready: lines.length > 0 && lines.every((l) => !l.problem) }
}
