import { createHash } from 'node:crypto'

import { sql } from '@readtraining/db'

import { renderEmail, wordsFor, type Words } from '../../emails/templates.mjs'
import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { payCode } from '../../lib/payCode.mjs'
import { sendEmail } from '../../lib/email.mjs'
import { vatIn } from '../../lib/money.mjs'
import { siteUrl } from '../../lib/supabase.mjs'
import { offersPassword, offersPasswordOrder } from './account.mjs'
import { extrasOf } from '../../lib/extras.mjs'

// The booking emails (M4-37 to M4-40), sent after the commit that changes the booking, never inside it: an email that can't be sent
// never undoes or holds up a booking, it is only reported (console.error, with the booking's reference and never an address or the
// email's words) and left out of what the call returns.
//   - sendBookingEmails, for a paid booking: the buyer's confirmation and receipt (one per booking, every course in it: M4-37), each
//     learner's joining instructions (one per learner per course: M4-38) and each provider's new-booking notice (one per provider, to
//     its order notice address, or its owner's until it saves one: M4-39);
//   - sendPaymentFailedEmail (M4-40): a booking not paid (a card declined: nothing charged, back to the basket), or a payment that
//     arrived when the booking could no longer be made and was refunded in full (plan M15).
// Each email goes once: it is written to the activity log as it is sent (email.*, routine), and one already there for the booking
// (and that learner or provider) is skipped, under a lock per email, so Stripe sending its event twice, or the daily tidy-up settling
// a booking the webhook also saw, never sends it twice.

type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]
type Writer = typeof Db | Tx

type Session = { date: string; end?: string; from: string; to: string }
// `firstAid`: the learner's answer to the SIA first aid question, null when it wasn't asked (decided 12 Dec 2026)
export type Learner = { id: string; firstName: string; lastName: string; email: string; firstAid?: 'have' | 'need' | null }
export type Line = {
  orderId: string
  orderRef: string
  providerId: string
  title: string
  packageName: string | null
  // the other courses its package included, as they were when booked (M4-51): `dated` ones the provider arranges after booking
  packageIncludes: { id: number; name: string; dated: boolean }[] | null
  quantity: number
  grossPence: number
  discountPence: number
  saverPence: number
  couponCode: string | null
  seller: { name: string; city: string | null; vatNumber: string | null }
  // 'arranged': a booking our team made with no date yet (architecture review G3): never worded as self-paced
  delivery: 'classroom' | 'live-online' | 'self-paced' | 'arranged'
  sessions: Session[]
  startsOn: string | null
  venue: { name: string; street: string | null; city: string | null; postcode: string | null } | null
  joinUrl: string | null
  details: string | null
  learners: Learner[]
  // first aid bought for learners who needed it (decided 14 Dec 2026): its reference, price and learner (the delegate's id)
  extras?: { ref: string; pricePence: number; delegateId: string | null; learner: string | null }[]
  // the order's two ticks (M5-40, orders.send_receipt / send_joining: an order taken by hand may leave either off), who took it
  // (orders.channel) and how it was paid; a booking made before them reads as both on, online
  sendReceipt?: boolean
  sendJoining?: boolean
  /** its date was cancelled (M5-41): no joining instructions for it */
  dateCancelled?: boolean
  /** moved to another date (M5-42): its joining instructions are sent again for that date, keyed on it */
  movedTo?: string | null
  /** the date it is for (null: self-paced, or a date still to be arranged) */
  cohortId?: string | null
  channel?: string
  method?: string
}
export type PaidBooking = {
  id: string
  ref: string
  view: string | null
  paidOn: string | null
  buyer: { name: string; email: string; company: string | null; address: string }
  amountPence: number // what the card paid
  walletPence: number
  klarna?: boolean // paid with Klarna (M4-52): its orders are 'bnpl'
  // booked by our team (Admin › Orders › Book for a customer, decided 15 Dec 2026): one order, no online payment; how it was paid
  staff?: 'invoice' | 'free'
  // the receipt's button: a staff booking's page in the buyer's account (an online one opens its own booking page with its view code)
  page?: string
  lines: Line[]
}

// ---- words made in code (pure: emails.test.mts) ---------------------------------------------------------------------------------
const money = (pence: number) => `£${(pence / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** A day as the site writes one ("Mon 9 Nov 2026"). */
export const dayText = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${iso}T00:00:00Z`)).replace(',', '')
const nextDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/** The booking's page (its view code opens it for whoever holds the email, as booking.mts checks it). */
export const viewCode = (idempotencyKey: string) => createHash('sha256').update(`view:${idempotencyKey}`, 'utf8').digest('hex')

/** A booking's courses in a few words, for a subject line: "First Aid", "First Aid and CCTV", "First Aid and 2 more". */
export function courseSummary(titles: string[]): string {
  const t = [...new Set(titles)]
  if (t.length <= 1) return t[0] ?? 'your course'
  if (t.length === 2) return `${t[0]} and ${t[1]}`
  return `${t[0]} and ${t.length - 1} more`
}

/**
 * When a date runs, one line per session ("Mon 9 Nov 2026, 09:30 to 16:30"; a session over several days "Mon 9 Nov 2026 to Wed 11
 * Nov 2026, 09:30 to 16:30"), or one line for days in a row at the same times.
 */
export function whenLines(sessions: Session[]): string[] {
  const sorted = [...sessions].sort((a, b) => (a.date + a.from).localeCompare(b.date + b.from))
  if (!sorted.length) return []
  const days = sorted.flatMap((s) => {
    const out: string[] = []
    for (let d = s.date; d <= (s.end || s.date); d = nextDay(d)) out.push(d)
    return out
  })
  const sameTimes = sorted.every((s) => s.from === sorted[0].from && s.to === sorted[0].to)
  const inARow = days.every((d, i) => i === 0 || nextDay(days[i - 1]) === d)
  const span = (from: string, to: string) => (from === to ? dayText(from) : `${dayText(from)} to ${dayText(to)}`)
  if (sameTimes && inARow) return [`${span(days[0], days[days.length - 1])}, ${sorted[0].from} to ${sorted[0].to}`]
  return sorted.map((s) => `${span(s.date, s.end || s.date)}, ${s.from} to ${s.to}`)
}

const titleOf = (l: Line) => (l.packageName ? `${l.title} (${l.packageName})` : l.title)
const listOf = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
/** What a package also includes, for each reader (M4-51, plan B11): a course taught on dates is arranged by the provider after
 *  booking; one that isn't (self-paced) the provider sets up. Empty when the package includes nothing else. */
export function includesLines(l: Pick<Line, 'packageIncludes' | 'seller'>, reader: 'buyer' | 'learner' | 'provider'): string[] {
  const inc = l.packageIncludes ?? []
  if (!inc.length) return []
  const dated = inc.filter((c) => c.dated).map((c) => c.name)
  const other = inc.filter((c) => !c.dated).map((c) => c.name)
  const out: string[] = []
  if (reader === 'provider') {
    if (dated.length) out.push(`Includes ${listOf(dated)}: contact each learner to arrange its date.`)
    if (other.length) out.push(`Includes ${listOf(other)}: send each learner how to start.`)
    return out
  }
  const who = reader === 'learner' ? 'you' : 'each learner'
  const lead = reader === 'learner' ? 'Your package also includes' : 'Includes'
  if (dated.length) out.push(`${lead} ${listOf(dated)}: ${l.seller.name} will contact ${who} to arrange its date.`)
  if (other.length) out.push(`${lead} ${listOf(other)}: ${l.seller.name} will send ${who} how to start.`)
  return out
}
const whenOf = (l: Line) => (l.sessions.length ? whenLines(l.sessions) : l.startsOn ? [`Starts ${dayText(l.startsOn)}`] : [])
const address = (v: NonNullable<Line['venue']>) => [v.street, [v.city, v.postcode].filter(Boolean).join(', ')].filter(Boolean).join(', ')
const paidFor = (l: Line) => l.grossPence - l.discountPence
/** The VAT inside what the buyer paid for a course (as the basket's "Includes VAT"), only when its seller was VAT registered. */
export const vatPaid = (l: Line) => (l.seller.vatNumber ? vatIn(paidFor(l)) : 0)
const names = (l: Line) => l.learners.map((x) => `${x.firstName} ${x.lastName}`).join(', ')

/** The receipt's box for one course: what, when, where, who, the seller as it stood, and what it cost (VAT only when registered). */
// a booking our team made with no date yet (decided 15 Dec 2026): the date comes later, and the learners' joining instructions with it
export const ARRANGED_BUYER = 'Date to be arranged: each learner gets their joining instructions by email once it is set.'
export const ARRANGED_PROVIDER = 'Date to be arranged: our team will set it and tell you.'
// the provider notice's closing line: what the learners have been sent
export const PROVIDER_JOINING = 'We have emailed each learner their joining instructions: the days and times, and the venue or the date’s joining link.'
export const PROVIDER_JOINING_LATER = 'For a date still to be arranged, each learner gets their joining instructions once our team sets it.'

export function receiptCourse(l: Line): string {
  const where = l.delivery === 'classroom' && l.venue ? `${l.venue.name}, ${address(l.venue)}` : l.delivery === 'live-online' ? 'Live online' : l.delivery === 'arranged' ? ARRANGED_BUYER : 'Self-paced'
  const seller = `Sold by ${l.seller.name}${l.seller.city ? `, ${l.seller.city}` : ''}${l.seller.vatNumber ? `. VAT number ${l.seller.vatNumber}` : ''}`
  const vat = vatPaid(l)
  return [
    titleOf(l),
    ...whenOf(l),
    where,
    `${plural(l.quantity, 'place')}${l.learners.length ? `: ${names(l)}` : ''}`,
    ...firstAidBought(l),
    ...includesLines(l, 'buyer'),
    seller,
    `${money(paidFor(l))}${vat ? `, including ${money(vat)} VAT` : ''}`,
  ].join('\n')
}

/** The receipt's payment box: the courses' full price, each discount, the total, how it was paid, VAT and who it was billed to. */
export function receiptPayment(b: PaidBooking): string {
  const gross = b.lines.reduce((n, l) => n + l.grossPence, 0)
  const saver = b.lines.reduce((n, l) => n + l.saverPence, 0)
  const other = b.lines.reduce((n, l) => n + l.discountPence - l.saverPence, 0)
  const code = b.lines.find((l) => l.couponCode)?.couponCode
  const vat = b.lines.reduce((n, l) => n + vatPaid(l), 0)
  return [
    // a free place booked by our team had nothing paid: the day it was booked
    b.paidOn ? `${b.staff === 'free' ? 'Booked on' : 'Paid on'} ${dayText(b.paidOn)}` : 'Payment',
    `${b.lines.some((l) => l.extras?.length) ? 'Courses and first aid' : 'Courses'}: ${money(gross)}`,
    ...(saver ? [`Skill Saver discount: −${money(saver)}`] : []),
    ...(other ? [`${code ? `Discount code ${code}` : 'Discount'}: −${money(other)}`] : []),
    `Total: ${money(gross - saver - other)}`,
    ...(b.walletPence ? [`Paid from your wallet credit: ${money(b.walletPence)}`] : []),
    ...(b.amountPence ? [`${b.klarna ? 'Paid with Klarna' : 'Paid by card'}: ${money(b.amountPence)}`] : []),
    ...(b.staff === 'invoice' ? [`Paid by invoice: ${money(gross - saver - other)}`] : b.staff === 'free' ? ['No charge: a free place booked by our team'] : []),
    // a free place the provider gave by phone (M5-37)
    ...(!b.staff && b.amountPence === 0 && b.lines.length && b.lines.every((l) => l.method === 'free' && l.channel === 'provider') ? [`No charge: a free place from ${listOf([...new Set(b.lines.map((l) => l.seller.name))])}`] : []),
    ...(vat ? [`Includes ${money(vat)} VAT`] : []),
    `Billed to ${[b.buyer.name, b.buyer.company, b.buyer.address].filter(Boolean).join(', ')}`,
  ].join('\n')
}

export const SET_PASSWORD_NOTE = 'We saved this booking to a ReadTraining account for this email address. To log in and see your bookings there, open your booking and choose Set your password.'
// a staff booking has no booking page outside the account: the way in is the log-in page's Forgot password? (as LoginForm says too)
export const SET_PASSWORD_NOTE_STAFF = 'We saved this booking to a ReadTraining account for this email address. To see your bookings there, set a password first: on the log-in page choose Forgot password? and enter this email address.'

/** The receipt's placeholders. `setPassword`: booked without signing in, its account made for it with no password yet. */
export function receiptVars(b: PaidBooking, setPassword: boolean): Record<string, string> {
  return {
    firstName: b.buyer.name.trim().split(/\s+/)[0] ?? '',
    reference: b.ref,
    course: courseSummary(b.lines.map((l) => l.title)),
    total: money(b.lines.reduce((n, l) => n + paidFor(l), 0)),
    courses: b.lines.map(receiptCourse).join('\n\n'),
    payment: receiptPayment(b),
    account: setPassword ? (b.staff ? SET_PASSWORD_NOTE_STAFF : SET_PASSWORD_NOTE) : '',
    ...(b.view ? { view: b.view } : {}),
    ...(b.page ? { page: b.page } : {}),
  }
}

/** One learner's joining instructions: when, where (the venue, the joining link, or how a self-paced course starts), the
 *  provider's own words about the date, and the booking. */
export function joiningVars(b: PaidBooking, l: Line, who: Learner, { reminder = false } = {}): Record<string, string> {
  const where =
    l.delivery === 'classroom' && l.venue
      ? ['Where', l.venue.name, address(l.venue)]
      : l.delivery === 'live-online'
        ? l.joinUrl
          ? ['Where', 'Live online. Join with this link:', l.joinUrl]
          : reminder
            // the reminder goes about two days before, so it can't say "if you haven't had it two days before" (review of M5-44, #3)
            ? ['Where', 'Live online. The joining link isn’t on this date yet: if you don’t have it by the day before the course, reply to this email and we’ll get it for you.']
            : ['Where', 'Live online. The joining link isn’t on this date yet: if you haven’t had it two days before the course, reply to this email and we’ll get it for you.']
        : ['How to start', `This course is self-paced: ${l.seller.name} will send you how to start.`]
  const when = whenOf(l)
  const self = who.email.toLowerCase() === b.buyer.email.toLowerCase()
  const items = [
    ...(when.length ? [['When', ...when]] : []),
    where,
    ...(includesLines(l, 'learner').length ? [['Also in your package', ...includesLines(l, 'learner')]] : []),
    ...(who.firstAid ? [['First aid', ...firstAidFor(l, who)]] : []),
    ...(l.details?.trim() ? [[`From ${l.seller.name}`, ...l.details.trim().split('\n')]] : []),
    ['Your booking', `Booking reference ${b.ref}`, ...(self ? [] : [`Booked by ${b.buyer.name}`])],
  ]
  return { firstName: who.firstName, course: titleOf(l), provider: l.seller.name, reference: b.ref, sessions: items.map((i) => i.join('\n')).join('\n\n') }
}

// ---- the course reminder (M5-44, D6) ------------------------------------------------------------------------------------------------
/**
 * Each learner on the booking's lines for one date, about two days before it starts (the daily step: checkout/reminders.mts), with the
 * joining email's details again (the days and times, the venue or joining link, the provider's notes). Once per learner and date; never
 * for an order whose joining tick was left off (M5-40, I-L4) or a cancelled date. Never throws; returns how many this call sent.
 */
export async function sendCourseReminder(db: Writer, o: { order_id: string; payment_id: string | null; cohort_id: string }): Promise<number> {
  let n = 0
  try {
    const b = o.payment_id ? await loadBooking(db, o.payment_id, ['paid', 'part_refunded']) : await loadStaffBooking(db, o.order_id, ['paid', 'part_refunded'])
    if (!b) return 0
    const w = await wordsOf(db, 'course-reminder')
    for (const l of b.lines) {
      if (l.cohortId !== o.cohort_id || l.sendJoining === false || l.dateCancelled) continue
      for (const who of l.learners) {
        const ok = await once(db, b.ref, 'email.course_reminder_sent', `${who.id}:${o.cohort_id}`, null, () =>
          sendEmail(renderEmail('course-reminder', w, joiningVars(b, l, who, { reminder: true }), siteUrl, who.email)), o.payment_id ? 'payment' : 'order')
        if (ok) n++
      }
    }
  } catch (e) {
    console.error(`booking emails: course reminder for order ${o.order_id}: ${(e as Error)?.message ?? 'error'}`)
  }
  return n
}

/** The bookings for each provider, in the order they were booked. */
export function byProvider(lines: Line[]): Map<string, Line[]> {
  const out = new Map<string, Line[]>()
  for (const l of lines) out.set(l.providerId, [...(out.get(l.providerId) ?? []), l])
  return out
}

// The SIA first aid line in a learner's joining instructions (their own answer at checkout), and the provider's list of who needs it
const FIRST_AID_LINES = {
  have: ['Bring your original Emergency First Aid at Work certificate. Its practical parts must have been taken face to face, and it must stay valid for at least 12 months from the course start. The provider checks it.'],
  need: ['You told us you still need an Emergency First Aid at Work certificate. Take one before this course starts: you can’t start the SIA course without it.'],
} as const
// a learner who needs first aid and bought it with this booking: the provider arranges its date (decided 14 Dec 2026)
const boughtFirstAid = (l: Line, who: Learner) => (l.extras ?? []).find((x) => x.delegateId === who.id)
const firstAidFor = (l: Line, who: Learner): readonly string[] => {
  const bought = who.firstAid === 'need' ? boughtFirstAid(l, who) : undefined
  return bought
    ? [`You booked Emergency First Aid at Work with this course (reference ${bought.ref}). ${l.seller.name} will contact you to arrange its date: take it before this course starts, as you can’t start the SIA course without it.`]
    : FIRST_AID_LINES[who.firstAid!]
}
const firstAidNeeded = (l: Line): string[] => {
  const need = l.learners.filter((x) => x.firstAid === 'need')
  // in place order (FA1, FA2…), as every page lists them (QA FA14-6)
  const bought = (l.extras ?? []).flatMap((e) => {
    const x = need.find((n) => n.id === e.delegateId)
    return x ? [`${x.firstName} ${x.lastName} (${e.ref})`] : []
  })
  const own = need.filter((x) => !boughtFirstAid(l, x)).map((x) => `${x.firstName} ${x.lastName}`)
  return [
    ...(bought.length ? [`First aid booked with you, arrange its date with them: ${bought.join(', ')}`] : []),
    ...(own.length ? [`Still needs first aid (their own answer, check the certificate on the day): ${own.join(', ')}`] : []),
  ]
}
// the receipt's first aid line for a course: how many, at what price each, and their references
const firstAidBought = (l: Line): string[] => {
  const x = l.extras ?? []
  return x.length ? [`Emergency First Aid at Work: ${plural(x.length, 'learner')} × ${money(x[0].pricePence)} (${x.map((e) => `${e.learner ?? 'place'} ${e.ref}`).join(', ')})`] : []
}

const priceLines = (l: Line): string[] => {
  const firstAid = (l.extras ?? []).reduce((n, x) => n + x.pricePence, 0)
  const places = l.grossPence - firstAid
  return [
    `Price: ${money(places)}${l.quantity > 1 ? ` for ${plural(l.quantity, 'place')}` : ''}`,
    ...(firstAid ? [`First aid: ${money(firstAid)} (${plural(l.extras!.length, 'learner')}), ${money(l.grossPence)} in all`] : []),
  ]
}

// how the booking was paid, in the provider's notice: online, or booked by our team (decided 15 Dec 2026)
const paidLine = (b: PaidBooking) =>
  b.staff === 'invoice' ? 'Booked by our team, paid by invoice' : b.staff === 'free' ? 'Booked by our team as a free place: no payment' : 'Paid online'

/** A provider's notice: each course with its date, places, learners' names, the full price it is paid on and the order. Never the
 *  buyer's payment details. A live online date with no joining link yet says so, so the provider adds one. */
export function providerVars(b: PaidBooking, lines: Line[], provider: string): Record<string, string> {
  const box = (l: Line) =>
    [
      titleOf(l),
      ...whenOf(l),
      l.delivery === 'classroom' && l.venue ? [l.venue.name, l.venue.city].filter(Boolean).join(', ') : l.delivery === 'live-online' ? 'Live online' : l.delivery === 'arranged' ? ARRANGED_PROVIDER : 'Self-paced',
      `${plural(l.quantity, 'place')}${l.learners.length ? `: ${names(l)}` : ''}`,
      ...firstAidNeeded(l),
      ...includesLines(l, 'provider'),
      // the places and first aid apart, so the price "for 3 places" is the places' (QA FA14-6)
      ...priceLines(l),
      paidLine(b),
      ...(l.delivery === 'live-online' && !l.joinUrl ? ['No joining link on this date yet: add it in your workspace before the course.'] : []),
      `Order ${l.orderRef}`,
    ].join('\n')
  return {
    provider,
    buyer: b.buyer.company ? `${b.buyer.name} (${b.buyer.company})` : b.buyer.name,
    course: courseSummary(lines.map((l) => l.title)),
    reference: b.ref,
    bookings: lines.map(box).join('\n\n'),
    // a date our team hasn't set yet has no joining instructions sent yet (they go when it is set: sendStaffJoining)
    joining: lines.every((l) => l.delivery === 'arranged')
      ? PROVIDER_JOINING_LATER
      : lines.some((l) => l.delivery === 'arranged')
        ? `${PROVIDER_JOINING} ${PROVIDER_JOINING_LATER}`
        : PROVIDER_JOINING,
  }
}

// ---- M4-40's words ------------------------------------------------------------------------------------------------------------
/** Why a booking wasn't completed: a card refused (nothing charged), or a payment refunded in full because the booking could no
 *  longer be made (paid.mts refundBooking's reasons). */
export type FailedWhy = 'declined' | 'too_many_declines' | 'places_gone' | 'cancelled' | 'wallet_returned' | 'wrong_amount' | 'learner_booked' | 'date_changed'
export const failedTemplate = (why: FailedWhy) => (why === 'declined' || why === 'too_many_declines' ? 'payment-failed' : 'payment-refunded')
export const FAILED_REASONS: Record<FailedWhy, string> = {
  declined: 'The card was declined.',
  too_many_declines: 'Too many cards were declined for it, so we cancelled it.',
  places_gone: 'By the time your payment reached us, the places had been taken, or the date or course was no longer available.',
  cancelled: 'The booking had already been cancelled when your payment reached us.',
  wallet_returned: 'The booking had already ended when your payment reached us.',
  wrong_amount: 'The amount paid didn’t match the booking.',
  // a late payment for someone already on the date (F3), or onto a date changed since Pay (F2); never naming the other booking or person
  learner_booked: 'By the time your payment was processed, one of the people on this booking already held a place on this course date, so we could not confirm the booking.',
  date_changed: 'The training provider changed the dates, times or venue of this course while your payment was being processed. As these are not the details you booked, we have not confirmed your place.',
}
/** What was given back: the card payment in full, and any wallet credit used, back in the wallet (holds.mts giveWalletBack). */
export const refundSentence = (cardPence: number, walletPence: number) =>
  `we have refunded your payment of ${money(cardPence)} in full to the card you paid with${walletPence ? `, and the ${money(walletPence)} of wallet credit you used is back in your wallet` : ''}.`

// ---- loading a booking -----------------------------------------------------------------------------------------------------------
type PaymentRow = { id: string; ref: string; status: string; buyer_email: string | null; amount_pence: number; wallet_pence: number; idempotency_key: string | null; paid_on: string | null }
type OrderRow = {
  id: string; ref: string; provider_id: string; course_title: string; package_name: string | null; package_includes: { id: number; name: string; dated: boolean }[] | null; method: string; quantity: number; gross_pence: number; discount_pence: number; saver_pence: number; coupon_code: string | null
  seller_name: string; seller_city: string | null; seller_vat_number: string | null; buyer_name: string; buyer_email: string; buyer_company: string | null; billing_line1: string | null; billing_city: string | null; billing_postcode: string | null
  delivery: string; sessions: Session[] | null; starts_on: string | null; join_url: string | null; details: string | null; venue_name: string | null; street: string | null; venue_city: string | null; postcode: string | null
  send_receipt: boolean; send_joining: boolean; channel: string; date_cancelled: boolean | null; cohort_id: string | null; moved: boolean
}

// the orders' columns every booking email reads (an online payment's orders, or one staff order)
const ORDER_COLS = sql`o.id, o.ref, o.provider_id, o.course_title, o.package_name, o.package_includes, o.method::text method, o.quantity, o.gross_pence, o.discount_pence, o.saver_pence, o.coupon_code,
           coalesce(o.seller_name, org.name) seller_name, o.seller_city, o.seller_vat_number, o.buyer_name, o.buyer_email, o.buyer_company,
           o.billing_line1, o.billing_city, o.billing_postcode,
           case when o.cohort_id is not null then k.method when o.self_paced then 'self-paced' else 'arranged' end delivery, k.sessions, coalesce(k.starts_on, o.starts_on)::text starts_on,
           k.join_url, k.details, v.name venue_name, v.street, v.city venue_city, v.postcode, o.send_receipt, o.send_joining, o.channel, k.cancelled_at is not null date_cancelled,
           o.cohort_id, exists (select 1 from public.activity_log mv where mv.action = 'order.moved' and mv.target_id = o.ref) moved`
const ORDER_FROM = sql`public.orders o join public.organisations org on org.id = o.provider_id
    left join public.cohorts k on k.id = o.cohort_id left join public.venues v on v.id = k.venue_id`

/** Each order as a booking email's line, with its learners and the first aid bought for them. */
async function linesOf(db: Writer, rows: OrderRow[]): Promise<Line[]> {
  const learners = rows.length
    ? await db.execute<{ id: string; order_id: string; first_name: string; last_name: string; email: string; first_aid: 'have' | 'need' | null }>(sql`
        select id, order_id, first_name, last_name, email, first_aid from public.order_delegates
        where order_id in (${sql.join(rows.map((r) => sql`${r.id}::uuid`), sql`, `)}) order by lower(first_name), lower(last_name), id`)
    : []
  const extras = await extrasOf(db, rows.map((r) => r.id))
  return rows.map((r) => ({
    orderId: r.id,
    orderRef: r.ref,
    providerId: r.provider_id,
    title: r.course_title,
    packageName: r.package_name,
    packageIncludes: r.package_includes ?? null,
    quantity: r.quantity,
    grossPence: r.gross_pence,
    discountPence: r.discount_pence,
    saverPence: r.saver_pence,
    couponCode: r.coupon_code,
    seller: { name: r.seller_name, city: r.seller_city, vatNumber: r.seller_vat_number },
    delivery: r.delivery === 'classroom' || r.delivery === 'live-online' || r.delivery === 'arranged' ? r.delivery : 'self-paced',
    sessions: r.sessions ?? [],
    startsOn: r.starts_on,
    venue: r.venue_name ? { name: r.venue_name, street: r.street, city: r.venue_city, postcode: r.postcode } : null,
    joinUrl: r.join_url,
    details: r.details,
    learners: learners.filter((x) => x.order_id === r.id).map((x) => ({ id: x.id, firstName: x.first_name, lastName: x.last_name, email: x.email, firstAid: x.first_aid })),
    extras: (extras.get(r.id) ?? []).map((x) => ({ ref: x.ref, pricePence: x.pricePence, delegateId: x.delegateId, learner: x.learner })),
    sendReceipt: r.send_receipt,
    sendJoining: r.send_joining,
    dateCancelled: Boolean(r.date_cancelled),
    movedTo: r.moved ? r.cohort_id : null,
    cohortId: r.cohort_id,
    channel: r.channel,
    method: r.method,
  }))
}

const addressOf = (r: OrderRow | undefined) => (r ? [r.billing_line1, r.billing_city, r.billing_postcode].filter(Boolean).join(', ') : '')

async function loadBooking(db: Writer, paymentId: string, orderStatuses: string[]): Promise<(PaidBooking & { status: string }) | null> {
  const [p] = await db.execute<PaymentRow>(sql`
    select id, ref, status::text status, buyer_email, amount_pence, wallet_pence, idempotency_key, to_char(paid_at at time zone 'Europe/London', 'YYYY-MM-DD') paid_on
    from public.payments where id = ${paymentId}::uuid`)
  if (!p) return null
  const rows = await db.execute<OrderRow>(sql`
    select ${ORDER_COLS} from ${ORDER_FROM}
    where o.payment_id = ${paymentId}::uuid and o.status::text in (${sql.join(orderStatuses.map((s) => sql`${s}`), sql`, `)})
    order by o.created_at, o.id`)
  const first = rows[0]
  return {
    id: p.id,
    ref: p.ref,
    status: p.status,
    view: p.idempotency_key ? viewCode(p.idempotency_key) : null,
    paidOn: p.paid_on,
    buyer: { name: first?.buyer_name ?? '', email: p.buyer_email ?? first?.buyer_email ?? '', company: first?.buyer_company ?? null, address: addressOf(first) },
    amountPence: p.amount_pence,
    walletPence: p.wallet_pence,
    klarna: rows.some((r) => r.method === 'bnpl'),
    lines: await linesOf(db, rows),
  }
}

/** A staff booking (our team's, paid outside Stripe: M5-47, C1) as a paid booking: its RT reference, the day it was booked, how it was
 *  paid; null unless paid. */
async function loadStaffBooking(db: Writer, orderId: string, statuses: string[] = ['paid']): Promise<PaidBooking | null> {
  const rows = await db.execute<OrderRow & { booked_on: string }>(sql`
    select ${ORDER_COLS}, to_char(o.created_at at time zone 'Europe/London', 'YYYY-MM-DD') booked_on from ${ORDER_FROM}
    where o.id = ${orderId}::uuid and o.channel = 'staff' and o.payment_id is null and o.status::text in (${sql.join(statuses.map((x) => sql`${x}`), sql`, `)})`)
  const o = rows[0]
  if (!o || (o.method !== 'invoice' && o.method !== 'free')) return null
  return {
    id: o.id,
    ref: o.ref,
    view: null,
    paidOn: o.booked_on,
    buyer: { name: o.buyer_name, email: o.buyer_email, company: o.buyer_company, address: addressOf(o) },
    amountPence: 0,
    walletPence: 0,
    staff: o.method,
    page: `/account/bookings/${encodeURIComponent(o.ref)}`,
    lines: await linesOf(db, rows),
  }
}

// ---- sending each email once -----------------------------------------------------------------------------------------------------
/**
 * Sends one email unless the log already has it for this booking (and this learner or provider, `to`: an id, never an address):
 * under a lock on that one email, so two callers at once send it once; logged as it is sent. False when skipped or not sent.
 */
async function once(db: Writer, ref: string, action: string, to: string | null, organisationId: string | null, send: () => Promise<boolean>, targetType: 'payment' | 'order' = 'payment'): Promise<boolean> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${action}:${ref}:${to ?? ''}`}))`)
      const [had] = await tx.execute(sql`
        select 1 from public.activity_log where target_type = ${targetType} and target_id = ${ref} and action = ${action}
          and coalesce(metadata->>'to', '') = ${to ?? ''} limit 1`)
      if (had) return false
      if (!(await send())) {
        console.error(`booking emails: ${action} for ${ref} could not be sent`)
        return false
      }
      await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId, action, targetType, targetId: ref, metadata: to ? { to } : {}, ip: null })
      return true
    })
  } catch (e) {
    console.error(`booking emails: ${action} for ${ref}: ${(e as Error)?.message ?? 'error'}`)
    return false
  }
}

// the words as saved now (an admin may change them at any time), or the built-in ones
const wordsOf = (db: Writer, key: string): Promise<Words> => wordsFor(db as typeof Db, key)

export type BookingEmailsSent = { buyer: boolean; learners: number; providers: number }

/**
 * The emails for a paid booking (M4-37 to M4-39), after the commit that paid it (and after accountForBooking, so a guest's receipt
 * can offer "Set your password"). Safe to call again: each email goes once. Never throws; returns what was sent by this call.
 */
export async function sendBookingEmails(db: Writer, paymentId: string): Promise<BookingEmailsSent> {
  const sent: BookingEmailsSent = { buyer: false, learners: 0, providers: 0 }
  let b: Awaited<ReturnType<typeof loadBooking>>
  try {
    b = await loadBooking(db, paymentId, ['paid', 'part_refunded'])
  } catch (e) {
    console.error(`booking emails: could not read payment ${paymentId}: ${(e as Error)?.message ?? 'error'}`)
    return sent
  }
  if (!b || b.status !== 'paid' || !b.lines.length) return sent
  const booking = b
  return sendPaid(db, booking, () => offersPassword(db, booking.id), 'payment')
}

/**
 * The same three emails for a booking our team made (Admin › Orders › Book for a customer, decided 15 Dec 2026): one order with no
 * online payment, after the commit that saved it and after afterStaffBooking put it in the buyer's account. Logged against the
 * order's RT reference; each once. Never throws.
 */
export async function sendStaffBookingEmails(db: Writer, orderId: string): Promise<BookingEmailsSent> {
  let b: Awaited<ReturnType<typeof loadStaffBooking>>
  try {
    b = await loadStaffBooking(db, orderId)
  } catch (e) {
    console.error(`booking emails: could not read order ${orderId}: ${(e as Error)?.message ?? 'error'}`)
    return { buyer: false, learners: 0, providers: 0 }
  }
  if (!b) return { buyer: false, learners: 0, providers: 0 }
  return sendPaid(db, b, () => offersPasswordOrder(db, orderId), 'order')
}

// Each learner's joining instructions, one per learner per course, each once; none yet for a date still to be arranged (they go when
// our team sets it: sendStaffJoining). Returns how many this call sent.
async function sendJoining(db: Writer, booking: PaidBooking, targetType: 'payment' | 'order'): Promise<number> {
  let n = 0
  try {
    const w = await wordsOf(db, 'joining-instructions')
    for (const l of booking.lines) {
      if (l.delivery === 'arranged') continue
      // the order's tick (M5-40): left off, no joining instructions for it, now or later
      if (l.sendJoining === false) continue
      // a date the provider cancelled (M5-41): nothing to join
      if (l.dateCancelled) continue
      for (const who of l.learners) {
        const ok = await once(db, booking.ref, 'email.joining_instructions_sent', l.movedTo ? `${who.id}:${l.movedTo}` : who.id, null, () =>
          sendEmail(renderEmail('joining-instructions', w, joiningVars(booking, l, who), siteUrl, who.email)),
        targetType)
        if (ok) n++
      }
    }
  } catch (e) {
    console.error(`booking emails: joining instructions for ${booking.ref}: ${(e as Error)?.message ?? 'error'}`)
  }
  return n
}

/**
 * A staff booking's date set by our team (admin.orders.setDate, decided 15 Dec 2026): each learner now gets their joining instructions,
 * once, after the commit that set it. Never throws; returns how many were sent.
 */
export async function sendStaffJoining(db: Writer, orderId: string): Promise<number> {
  try {
    const b = await loadStaffBooking(db, orderId, ['paid', 'part_refunded'])
    return b ? await sendJoining(db, b, 'order') : 0
  } catch (e) {
    console.error(`booking emails: joining instructions for order ${orderId}: ${(e as Error)?.message ?? 'error'}`)
    return 0
  }
}

async function sendPaid(db: Writer, booking: PaidBooking, setPasswordOf: () => Promise<boolean>, targetType: 'payment' | 'order'): Promise<BookingEmailsSent> {
  const sent: BookingEmailsSent = { buyer: false, learners: 0, providers: 0 }

  // M4-37: the buyer's confirmation and receipt; left off on every order (M5-40, a provider's or our team's order taken by hand):
  // none, now or later
  if (booking.buyer.email && booking.lines.some((l) => l.sendReceipt !== false)) {
    try {
      const setPassword = await setPasswordOf()
      const w = await wordsOf(db, 'booking-confirmed')
      sent.buyer = await once(db, booking.ref, 'email.booking_confirmation_sent', null, null, () =>
        sendEmail(renderEmail('booking-confirmed', w, receiptVars(booking, setPassword), siteUrl, booking.buyer.email)),
      targetType)
    } catch (e) {
      console.error(`booking emails: receipt for ${booking.ref}: ${(e as Error)?.message ?? 'error'}`)
    }
  }

  // M4-38: each learner's joining instructions, one per learner per course
  sent.learners = await sendJoining(db, booking, targetType)

  // M4-39: each provider's notice, to its order notice address (or its owner's until it saves one)
  try {
    // no notice for an order the provider took itself (M5-40): it knows, and its bell already rang
    const groups = byProvider(booking.lines.filter((l) => l.channel !== 'provider'))
    const ids = [...groups.keys()]
    if (!ids.length) return sent
    const to = await db.execute<{ id: string; name: string; order_email: string | null; owner_email: string | null; owner_first: string | null }>(sql`
      select o.id, o.name, o.order_email, u.email owner_email, pr.first_name owner_first from public.organisations o
      left join public.organisation_members m on m.organisation_id = o.id and m.role = 'owner'
      left join auth.users u on u.id = m.user_id left join public.profiles pr on pr.id = m.user_id
      where o.id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`)
    const w = await wordsOf(db, 'provider-new-booking')
    for (const [id, lines] of groups) {
      const o = to.find((r) => r.id === id)
      const email = o?.order_email || o?.owner_email
      if (!o || !email) {
        console.error(`booking emails: provider notice for ${booking.ref}: the provider has no address to send to`)
        continue
      }
      // a notice address of its own: nobody's name to greet; the owner's: their first name
      const firstName = o.order_email ? '' : o.owner_first ?? ''
      const ok = await once(db, booking.ref, 'email.provider_booking_sent', id, id, () =>
        sendEmail(renderEmail('provider-new-booking', w, { ...providerVars(booking, lines, lines[0].seller.name), firstName }, siteUrl, email)),
      targetType)
      if (ok) sent.providers++
    }
  } catch (e) {
    console.error(`booking emails: provider notices for ${booking.ref}: ${(e as Error)?.message ?? 'error'}`)
  }
  return sent
}

/**
 * M4-40, after the commit that ended or refunded the booking: the buyer is told once per booking that it wasn't completed. A card
 * refused ('declined', 'too_many_declines'): nothing charged, back to the basket; never for a booking that is paid or refunded. A
 * payment refunded in full because the booking could no longer be made (the late-payment refund's reasons): only once the booking
 * is refunded. Never throws; true when sent by this call.
 */
export async function sendPaymentFailedEmail(db: Writer, paymentId: string, why: FailedWhy): Promise<boolean> {
  const key = failedTemplate(why)
  try {
    const b = await loadBooking(db, paymentId, key === 'payment-failed' ? ['pending', 'failed'] : ['failed', 'refunded'])
    if (!b || !b.buyer.email) return false
    if (key === 'payment-failed' ? !['pending', 'failed', 'cancelled'].includes(b.status) : b.status !== 'refunded') return false
    const w = await wordsOf(db, key)
    // a late payment's refund Stripe failed, paid back by our team another way (Q1-C): said so, never "to the card you paid with"
    const [byHand] = key === 'payment-refunded' ? await db.execute(sql`select 1 from public.activity_log where action = 'admin.late_refund_paid_another_way' and target_type = 'payment' and target_id = ${b.ref} limit 1`) : []
    const vars = {
      firstName: b.buyer.name.trim().split(/\s+/)[0] ?? '',
      reference: b.ref,
      course: courseSummary(b.lines.map((l) => l.title)),
      total: money(b.amountPence),
      reason: FAILED_REASONS[why],
      refund: byHand ? `our team has paid back your payment of ${money(b.amountPence)} to you directly${b.walletPence ? `, and the ${money(b.walletPence)} of wallet credit you used is back in your wallet` : ''}.` : refundSentence(b.amountPence, b.walletPence),
      ...(b.view ? { view: b.view } : {}),
    }
    return await once(db, b.ref, key === 'payment-failed' ? 'email.payment_failed_sent' : 'email.payment_refunded_sent', null, null, () =>
      sendEmail(renderEmail(key, w, vars, siteUrl, b.buyer.email)),
    )
  } catch (e) {
    console.error(`booking emails: ${key} for payment ${paymentId}: ${(e as Error)?.message ?? 'error'}`)
    return false
  }
}

// ---- payment links (M5-38, docs/phase-8-build-detail.md) --------------------------------------------------------------------------
/** A link's deadline as the emails and pages write it, in UK time ("Tue 22 Dec 2026, 14:30"). */
export const deadlineText = (at: string | Date) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(new Date(at))
    .replace(/,(?= \d{1,2} )/, '')
    .replace(' at ', ', ')

type LinkFacts = { key: string; hold: string | null; status: string; sender: string }
async function linkFacts(db: Writer, paymentId: string): Promise<LinkFacts | null> {
  const [p] = await db.execute<{ key: string | null; hold: string | null; status: string; staff: boolean; seller: string | null }>(sql`
    select p.idempotency_key key, p.hold_expires_at hold, p.status::text status,
           bool_or(o.channel = 'staff') staff, min(coalesce(o.seller_name, g.name)) seller
    from public.payments p join public.orders o on o.payment_id = p.id join public.organisations g on g.id = o.provider_id
    where p.id = ${paymentId}::uuid and o.method = 'payment_link' group by p.id`)
  if (!p?.key) return null
  // who to call: the provider that took it, or ReadTraining for our team's link
  return { key: p.key, hold: p.hold, status: p.status, sender: p.staff ? 'ReadTraining' : p.seller ?? 'ReadTraining' }
}

/**
 * The customer's payment link email (`payment-link`), or its reminder the morning before the deadline (`payment-link-reminder`):
 * once for each link sent (`round`: how many times it has been resent; a Resend sends a new one). Only while the booking is waiting
 * for payment and its link is live. Never throws; true when sent by this call.
 */
export async function sendLinkEmail(db: Writer, paymentId: string, kind: 'payment-link' | 'payment-link-reminder', round: number): Promise<boolean> {
  try {
    const f = await linkFacts(db, paymentId)
    if (!f || f.status !== 'pending' || !f.hold || new Date(f.hold) <= new Date()) return false
    const b = await loadBooking(db, paymentId, ['pending'])
    if (!b || !b.buyer.email || !b.lines.length) return false
    const w = await wordsOf(db, kind)
    const vars = {
      firstName: b.buyer.name.trim().split(/\s+/)[0] ?? '',
      reference: b.ref,
      course: courseSummary(b.lines.map((l) => l.title)),
      total: money(b.lines.reduce((n, l) => n + paidFor(l), 0)),
      deadline: deadlineText(f.hold),
      sender: f.sender,
      courses: b.lines.map(receiptCourse).join('\n\n'),
      code: payCode(f.key, b.buyer.email),
    }
    return await once(db, b.ref, kind === 'payment-link' ? 'email.payment_link_sent' : 'email.payment_link_reminder_sent', `round-${round}`, null, () => sendEmail(renderEmail(kind, w, vars, siteUrl, b.buyer.email)))
  } catch (e) {
    console.error(`booking emails: ${kind} for payment ${paymentId}: ${(e as Error)?.message ?? 'error'}`)
    return false
  }
}

/** A link that ended unpaid (its deadline passed): the customer is told once that the places were released. Never throws. */
export async function sendLinkEnded(db: Writer, paymentId: string): Promise<boolean> {
  try {
    const f = await linkFacts(db, paymentId)
    if (!f || f.status !== 'failed' || !f.hold) return false
    const b = await loadBooking(db, paymentId, ['failed'])
    if (!b || !b.buyer.email || !b.lines.length) return false
    const w = await wordsOf(db, 'payment-link-ended')
    const vars = { firstName: b.buyer.name.trim().split(/\s+/)[0] ?? '', reference: b.ref, course: courseSummary(b.lines.map((l) => l.title)), deadline: deadlineText(f.hold), sender: f.sender }
    return await once(db, b.ref, 'email.payment_link_ended_sent', null, null, () => sendEmail(renderEmail('payment-link-ended', w, vars, siteUrl, b.buyer.email)))
  } catch (e) {
    console.error(`booking emails: payment-link-ended for payment ${paymentId}: ${(e as Error)?.message ?? 'error'}`)
    return false
  }
}

/** A link its sender cancelled (decision B, the user 23 Dec): the customer is told once that nothing was charged and who to contact.
 *  Never for one a date's cancel ended (its own email, dateEmails.mts). Never throws. */
export async function sendLinkCancelled(db: Writer, paymentId: string): Promise<boolean> {
  try {
    const f = await linkFacts(db, paymentId)
    if (!f || f.status !== 'cancelled') return false
    const b = await loadBooking(db, paymentId, ['failed'])
    if (!b || !b.buyer.email || !b.lines.length) return false
    const w = await wordsOf(db, 'payment-link-cancelled')
    const vars = { firstName: b.buyer.name.trim().split(/\s+/)[0] ?? '', reference: b.ref, course: courseSummary(b.lines.map((l) => l.title)), sender: f.sender }
    return await once(db, b.ref, 'email.payment_link_cancelled_sent', null, null, () => sendEmail(renderEmail('payment-link-cancelled', w, vars, siteUrl, b.buyer.email)))
  } catch (e) {
    console.error(`booking emails: payment-link-cancelled for payment ${paymentId}: ${(e as Error)?.message ?? 'error'}`)
    return false
  }
}
