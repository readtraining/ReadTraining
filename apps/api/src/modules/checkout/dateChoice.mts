import { createHmac, timingSafeEqual } from 'node:crypto'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { sql } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { disputeOpenOn } from '../../lib/refundOpen.mjs'
import { UNRECORDED_FOR_CUSTOMER, unrecordedFor, unrecordedOn, unrecordedWords, type Unrecorded } from '../../lib/unrecordedRefund.mjs'
import { siteUrl } from '../../lib/supabase.mjs'
import { approveRefund, lockOrder, moneyOf, cancelFreeOrder, creditCardFee } from '../admin/money.mjs'
import { learnerOnDate } from '../../lib/bookings.mjs'
import { addNotice, providerRecipients } from '../../lib/notifications.mjs'
import { sendBookingEmails, sendStaffJoining } from './emails.mjs'
import { loadQuote, priceOf, priceQuote } from './quote.mjs'
import { sendRefund } from '../admin/refundSend.mjs'
import { afterRefundChange } from '../admin/refundEmails.mjs'
import { ukToday } from '../provider/courses.mjs'
import { cancelledByStaff, choiceDeadline, waitingOn } from '../../lib/cancelledDate.mjs'
export { CHOICE_DAYS, choiceDeadline, waitingOn } from '../../lib/cancelledDate.mjs'

// A date the provider cancelled with bookings on it (M5-41, plan §3; T7): each booking waits for its buyer's choice, a full refund or
// another date (M5-42), for 14 days; then the daily step refunds it in full by the rule. "Waiting" is worked out, with no column: a
// paid or part-refunded order on a cancelled date that has the `cohort.cancelled_with_bookings` line (a date cancelled before this
// release, or with no bookings, never enters it). A refund or a move takes it out (refunded, or another date).

type Writer = typeof Db | Parameters<Parameters<typeof Db.transaction>[0]>[0]
type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]

// ---- the choice link: an HMAC of the order's id with a server-only secret (I-M5): never derived from a key a browser made ----------
const secret = () => process.env.CHOICE_LINK_SECRET?.trim() || null
export const choiceCode = (orderId: string) => {
  const s = secret()
  return s ? createHmac('sha256', s).update(`choice:${orderId}`).digest('hex') : null
}
/** The choice page's address on our own site (the buyer's booking page links to it), or null without the secret */
export const choicePath = (ref: string, orderId: string) => {
  const code = choiceCode(orderId)
  return code ? `/booking/choice/${encodeURIComponent(ref)}?k=${code}` : null
}
/** The buyer's choice page for an order, or null when the secret isn't set (the email then says to contact us) */
export const choiceUrl = (ref: string, orderId: string) => {
  const code = choiceCode(orderId)
  return code ? `${siteUrl}/booking/choice/${encodeURIComponent(ref)}?k=${code}` : null
}
const sameCode = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

export const choiceInput = z.object({ ref: z.string().regex(/^RT-\d{4}-\d{6}$/), code: z.string().regex(/^[0-9a-f]{64}$/) })
const NOT_FOUND = 'This link isn’t valid. Check you opened the whole link from your email, or contact us.'

/** The order this choice link opens, or "not found" (a wrong code, another booking's, or the secret not set). */
export async function choiceOrder(db: Writer, input: z.infer<typeof choiceInput>): Promise<string> {
  const [o] = await db.execute<{ id: string }>(sql`select id from public.orders where ref = ${input.ref}`)
  const code = o ? choiceCode(o.id) : null
  if (!o || !code || !sameCode(code, input.code)) throw new TRPCError({ code: 'NOT_FOUND', message: NOT_FOUND })
  return o.id
}

export type ChoiceView = {
  ref: string; course: string; provider: string; startsOn: string | null; reason: string | null
  /** our staff cancelled it: said as "was cancelled", never the provider's (outside review #4, #15) */
  byStaff: boolean
  state: 'waiting' | 'refunded' | 'moved' | 'closed'; deadline: string | null; leftPence: number; free: boolean; disputed: boolean
  /** the dates it can move to instead (M5-42), while waiting */
  dates: MoveOption[]
}
/** What the choice page shows: the booking only (never its learners or payment details), its state and what can be chosen. */
export async function choiceView(db: Writer, orderId: string): Promise<ChoiceView> {
  const [r] = await db.execute<{ ref: string; course: string; provider: string; starts_on: string | null; reason: string | null; waiting: boolean; status: string; cancelled: boolean; deadline: string | null; disputed: boolean; moved: boolean; by_staff: boolean }>(sql`
    select o.ref, o.course_title course, coalesce(o.seller_name, g.name) provider, coalesce(k.starts_on, o.starts_on)::text starts_on, k.cancel_reason reason,
      ${cancelledByStaff('k.id')} by_staff,
      ${waitingOn('o')} waiting, o.status::text status, k.cancelled_at is not null cancelled, ${choiceDeadline('o')}::text deadline, ${disputeOpenOn('o.id')} disputed,
      exists (select 1 from public.activity_log m where m.action = 'order.moved' and m.target_id = o.ref) moved
    from public.orders o join public.organisations g on g.id = o.provider_id left join public.cohorts k on k.id = o.cohort_id where o.id = ${orderId}::uuid`)
  const o = await lockFree(db, orderId)
  const m = await moneyOf(db, o)
  const state = r.waiting ? 'waiting' : r.status === 'refunded' ? 'refunded' : r.moved && !r.cancelled ? 'moved' : 'closed'
  // the provider's reason only, never our team's (H1)
  return { ref: r.ref, course: r.course, provider: r.provider, startsOn: r.starts_on, reason: r.reason, byStaff: r.by_staff, state, deadline: r.deadline, leftPence: Math.max(0, m.left), free: m.paid <= 0, disputed: r.disputed,
    dates: state === 'waiting' && !r.disputed ? await moveOptions(db, orderId) : [] }
}
// the order's row as moneyOf reads it, without a lock (a read)
async function lockFree(db: Writer, id: string) {
  const [o] = await db.execute<Parameters<typeof moneyOf>[1]>(sql`select id, ref, provider_id, gross_pence, discount_pence, method, status, fee_bps, commission_bps, buyer_name, course_title from public.orders where id = ${id}::uuid`)
  return o
}

export type Chooser = { kind: 'buyer' } | { kind: 'system' } | { kind: 'staff'; userId: string; ip: string | null; mayRefund?: (pence: number) => boolean }

/**
 * S2: a refund made in Stripe's dashboard on this booking's payment isn't recorded yet, so no refund is decided on it now (the same money
 * could go back twice). Found inside the transaction before anything is written, then said here, after it: the customer gets plain words
 * and our team an Important alert (refund.choice_blocked, the user 30 Dec), our team its own words; the 14-day step never gets here
 * (lapsedChoices leaves such bookings out) and, at the same moment, is refused like anyone, trying again the next night.
 */
async function refuseUnrecorded(db: typeof Db, orderId: string, by: Chooser, u: Unrecorded): Promise<never> {
  if (by.kind === 'buyer') {
    const [o] = await db.execute<{ ref: string; provider_id: string }>(sql`select ref, provider_id from public.orders where id = ${orderId}::uuid`)
    // once per booking and Stripe refund, however often they press
    const [had] = await db.execute(sql`select 1 from public.activity_log where action = 'refund.choice_blocked' and target_id = ${o?.ref ?? orderId} and metadata->>'stripe' = ${u.stripeRefundId} limit 1`)
    if (!had) await logActivity(db, { actorUserId: null, actorIdentity: 'system', organisationId: o?.provider_id ?? null, action: 'refund.choice_blocked', targetType: 'order', targetId: o?.ref ?? orderId, metadata: { payment: u.payment, stripe: u.stripeRefundId, by: 'customer' }, ip: null })
    throw new TRPCError({ code: 'CONFLICT', message: UNRECORDED_FOR_CUSTOMER })
  }
  throw new TRPCError({ code: 'CONFLICT', message: unrecordedWords(u) })
}

/**
 * A full refund of what is left on a booking waiting for its buyer's choice (the buyer's choice page, our team on their behalf, or
 * the 14-day step), approved by the rule (T7: outside the admins' limits, `asked_by 'system'`), through the same steps as an approved
 * refund (approveRefund: the ledger, the wallet's share, how it goes back). A £0 booking has nothing to refund: the 14-day step
 * cancels it instead (cancelFreeOrder); the buyer chooses another date. Under the order's lock, so a second choice (or the step at
 * the same moment) is told it is already chosen.
 */
export async function refundCancelledDate(db: typeof Db, orderId: string, by: Chooser): Promise<{ refundId: string | null; cancelled?: boolean }> {
  const out: { refundId: string | null; cancelled?: boolean; back?: Awaited<ReturnType<typeof approveRefund>>; unrecorded?: Unrecorded } = await db.transaction(async (tx: Tx) => {
    const o = await lockOrder(tx, orderId)
    const [w] = await tx.execute<{ waiting: boolean; disputed: boolean; cohort_id: string | null }>(sql`
      select ${waitingOn('o')} waiting, ${disputeOpenOn('o.id')} disputed, o.cohort_id from public.orders o where o.id = ${o.id}::uuid`)
    if (!w?.waiting) throw new TRPCError({ code: 'CONFLICT', message: 'A choice has already been made for this booking.' })
    if (w.disputed) throw new TRPCError({ code: 'CONFLICT', message: 'This payment is disputed with the bank, so the dispute decides its money.' })
    const m = await moneyOf(tx, o)
    if (m.paid <= 0) {
      if (by.kind !== 'system') throw new TRPCError({ code: 'BAD_REQUEST', message: 'This booking was free, so there is nothing to refund. Choose another date instead.' })
      await cancelFreeOrder(tx, o, 'The date was cancelled and no other date was chosen')
      await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: o.provider_id, action: 'order.cancelled_date_closed', targetType: 'order', targetId: o.ref, metadata: { why: 'lapsed' }, ip: null })
      const [b] = await tx.execute<{ buyer_user_id: string | null }>(sql`select buyer_user_id from public.orders where id = ${o.id}::uuid`)
      if (b?.buyer_user_id) await addNotice(tx, b.buyer_user_id, { kind: 'learner.booking', title: `Booking closed: ${o.course_title}. No other date was chosen`, link: `/account/bookings/${o.ref}` })
      return { refundId: null, cancelled: true }
    }
    if (m.left <= 0) throw new TRPCError({ code: 'CONFLICT', message: 'Nothing is left to refund on this booking.' })
    // S2: nothing written yet; said after the transaction (refuseUnrecorded)
    const unrecorded = await unrecordedFor(tx, o.id)
    if (unrecorded) return { refundId: null, unrecorded }
    // the card fee's payer, as it was when the date was cancelled (never today's setting: the F4-1 lesson)
    const [c] = await tx.execute<{ fee: string | null }>(sql`
      select metadata->>'fee' fee from public.activity_log where action = 'cohort.cancelled_with_bookings' and target_id = ${w.cohort_id} order by id limit 1`)
    const [r] = await tx.execute<{ id: string }>(sql`
      insert into public.refunds (order_id, amount_pence, asked_pence, reason, kind, asked_by, status)
      values (${o.id}::uuid, ${m.left}, ${m.left}, 'The date was cancelled', 'refund', 'system', 'requested') returning id`)
    const back = await approveRefund(tx, o, { id: r.id, extraId: null }, m.left, { by: by.kind === 'staff' ? by.userId : null, note: null })
    if (c?.fee === 'readtraining') await creditCardFee(tx, o, r.id, m.left)
    await logActivity(tx, {
      actorUserId: by.kind === 'staff' ? by.userId : null, actorIdentity: by.kind === 'staff' ? 'admin' : 'system', organisationId: o.provider_id,
      action: 'refund.date_cancelled', targetType: 'order', targetId: o.ref,
      metadata: { pounds: (m.left / 100).toFixed(2), chosenBy: by.kind, back: back.via, refund: r.id, fee: c?.fee ?? 'provider' }, ip: by.kind === 'staff' ? by.ip : null,
    })
    return { refundId: r.id, back }
  })
  if (out.unrecorded) return refuseUnrecorded(db, orderId, by, out.unrecorded)
  if (!out.refundId) {
    // a free booking closed: the person who booked it is told (outside review #2)
    if (out.cancelled) {
      const { afterChoiceClosed } = await import('./dateEmails.mjs')
      await afterChoiceClosed(db, orderId)
    }
    return out
  }
  // the card's part to Stripe after the commit (the nightly retry sends one that couldn't go now), then the emails its state calls for
  if (out.back?.via === 'stripe' && out.back.outsidePence > 0) await sendRefund(db, out.refundId, { wait: by.kind !== 'system' })
  await afterRefundChange(db, out.refundId)
  return { refundId: out.refundId }
}

// ---- another date instead (M5-42, plan §4; §9 Q2, Q3; the user 22 Dec) ---------------------------------------------------------------
// A booking waiting for its choice may move to another of the same course's dates (the provider's own; never by the provider: Q2), at the
// same price or cheaper only (Q3: no pay-the-difference), with the same package including the same courses (I-L3), places for the whole
// booking, a classroom date for one with first aid, and none of its learners already on that date. Cheaper: the buyer's share of the
// difference (never Read Training's discount) is refunded by the rule, the card fee credit following its cancellation's setting. A free
// booking moves to the same price or cheaper, with nothing to refund. Prices, places and packages come from the checkout's own quote.

type MoveOrder = {
  id: string; ref: string; provider_id: string; course_id: number; course_title: string; quantity: number; unit_pence: number; discount_pence: number
  gross_pence: number; method: string; status: string; fee_bps: number; commission_bps: number; buyer_name: string
  package_name: string | null; package_includes: { id: number }[] | null; cohort_id: string | null; payment_id: string | null; buyer_user_id: string | null; first_aid: boolean
  moved_unit_pence: number | null
}
const MOVE_ORDER = sql`o.id, o.ref, o.provider_id, o.course_id, o.course_title, o.quantity, o.unit_pence, o.discount_pence, o.package_name, o.package_includes,
  o.gross_pence, o.method::text method, o.status::text status, o.fee_bps, o.commission_bps, o.buyer_name,
  o.cohort_id, o.payment_id, o.buyer_user_id, o.moved_unit_pence,
  (exists (select 1 from public.order_delegates d where d.order_id = o.id and d.first_aid is not null) or exists (select 1 from public.order_extras x where x.order_id = o.id)) first_aid`
const idsOf = (inc: { id: number }[] | null) => (inc ?? []).map((x) => x.id).sort((a, b) => a - b).join(',')

export type MoveOption = { cohortId: string; startsOn: string; endsOn: string; method: string; sessions: unknown; venue: { name: string; city: string | null } | null; unitPence: number; refundPence: number }

// What a move compares and refunds (review of M5-42, #1 and #2; system review S4, 30 Dec). Never the order's original price alone, which
// ignores what was given back since (a second cancelled date, a part refund) and is £0 for a free place taken by hand.
//   - which dates, and the gap a cheaper one refunds: the price a place of the date the booking is on, as it was when the booking got
//     there (`listUnit`), never a price changed since (S4: paid £100, the date lowered to £60, then cancelled, must still compare with
//     £100). It is the moved-to date's price at the move once moved (`moved_unit_pence`, the architect's R4); otherwise, for a booking
//     priced by the checkout's quote (it has a payment and paid more than £0: online, payment links, the provider's New order), the price
//     it was bought at (`unit_pence`); and for a free place or a price our team typed (no payment, or £0), the list price now, as decided
//     on 22 Dec (the user's answer 4, 30 Dec);
//   - the refund for a cheaper one: the least of what is left on it, what the buyer still holds (paid less given back) less the new
//     date's cost to them (its places and the order's first aid, in the share they paid), and that gap in that share. So a free booking
//     gets £0, a part-refunded one nothing extra, and a price our team typed above the list never refunds the gap.
type MoveMoney = { stillPaid: number; left: number; ratio: number; extras: number; listUnit: number }
async function moveMoney(db: Writer, o: MoveOrder): Promise<MoveMoney> {
  const m = await moneyOf(db, o)
  const ratio = o.gross_pence > 0 ? Math.max(0, o.gross_pence - o.discount_pence) / o.gross_pence : 0
  const [x] = await db.execute<{ pence: number }>(sql`select coalesce(sum(price_pence), 0)::int pence from public.order_extras where order_id = ${o.id}::uuid and refunded_at is null`)
  // the price it is compared with (above): moved before, the price at that move; bought through the quote, the price paid; otherwise the
  // list price now of the date it is on, by its package (the order's own price when that can't be read)
  let listUnit = o.unit_pence
  if (o.moved_unit_pence !== null) listUnit = o.moved_unit_pence
  else if (o.payment_id && o.unit_pence > 0) listUnit = o.unit_pence
  else if (o.cohort_id) {
    const data = await loadQuote(db, [{ cohortId: o.cohort_id, quantity: o.quantity, ...(o.package_name ? { package: o.package_name } : {}) }])
    const d = data.dates.get(o.cohort_id)
    if (d) {
      const price = priceOf(d.tiers, { pricePence: d.pricePence, wasPricePence: d.wasPricePence, sia: (d as { sia?: boolean }).sia }, o.package_name ?? undefined, data.included)
      if ('unitPence' in price) listUnit = price.unitPence
    }
  }
  return { stillPaid: Math.max(0, m.paid - m.given), left: Math.max(0, m.left), ratio, extras: x?.pence ?? 0, listUnit }
}
const refundOf = (o: MoveOrder, mm: MoveMoney, newUnit: number) => {
  const cost = Math.round((newUnit * o.quantity + mm.extras) * mm.ratio)
  const gap = Math.round((mm.listUnit - newUnit) * o.quantity * mm.ratio)
  return Math.max(0, Math.min(mm.left, mm.stillPaid - cost, gap))
}

/** The dates this booking can move to, each with its price and what would be refunded. `only`: just that date (the move checks it again). */
async function optionsFor(db: Writer, o: MoveOrder, only?: string): Promise<MoveOption[]> {
  const dates = await db.execute<{ id: string; method: string }>(sql`
    select k.id, k.method from public.cohorts k where k.course_id = ${o.course_id} and k.cancelled_at is null and k.starts_on > ${ukToday()}::date
      and k.id is distinct from ${o.cohort_id}::uuid ${only ? sql`and k.id = ${only}::uuid` : sql``}
    order by k.starts_on, k.id limit 40`)
  const fits = dates.filter((d) => !o.first_aid || d.method === 'classroom')
  if (!fits.length) return []
  const lines = fits.map((d) => ({ cohortId: d.id, quantity: o.quantity, ...(o.package_name ? { package: o.package_name } : {}) }))
  // each date priced on its own (one quote per date: a quote counts places across its lines, and these are alternatives)
  const learners = await db.execute<{ email: string }>(sql`select lower(email) email from public.order_delegates where order_id = ${o.id}::uuid`)
  const mm = await moveMoney(db, o)
  const out: MoveOption[] = []
  for (const l of lines) {
    const q = priceQuote([l], await loadQuote(db, [l]), null).lines[0]
    if (!q || q.problem || q.unitPence == null || q.unitPence > mm.listUnit) continue
    if (idsOf(q.includes) !== idsOf(o.package_includes)) continue
    if (learners.length && (await learnerOnDate(db, learners.map((x) => ({ cohort: l.cohortId, email: x.email }))))) continue
    out.push({ cohortId: l.cohortId, startsOn: q.startsOn!, endsOn: q.endsOn!, method: q.method!, sessions: q.sessions, venue: q.venue ? { name: (q.venue as { name: string }).name, city: (q.venue as { city?: string | null }).city ?? null } : null, unitPence: q.unitPence, refundPence: refundOf(o, mm, q.unitPence) })
  }
  return out
}

/** The dates a waiting booking can move to (the choice page, our team's order page); none when it isn't waiting. */
export async function moveOptions(db: Writer, orderId: string): Promise<MoveOption[]> {
  const [o] = await db.execute<MoveOrder & { waiting: boolean }>(sql`select ${MOVE_ORDER}, ${waitingOn('o')} waiting from public.orders o where o.id = ${orderId}::uuid`)
  return o?.waiting ? optionsFor(db, o) : []
}

/**
 * Moves a waiting booking to another date (the buyer, or our team for them): under the course (share), the new date and the order's
 * locks (setDate's order), every rule checked again; then its date, start day and date as seen change (the unit price paid stays),
 * the difference refunded when cheaper, logged order.moved; after the commit the refund goes out and each learner gets joining
 * instructions for the new date (a moved order's own key: I-M2).
 */
export async function moveCancelledDate(db: typeof Db, orderId: string, toCohort: string, by: Exclude<Chooser, { kind: 'system' }>): Promise<{ refundId: string | null; startsOn: string }> {
  const out = await db.transaction(async (tx: Tx) => {
    const [pre] = await tx.execute<{ course_id: number }>(sql`select course_id from public.orders where id = ${orderId}::uuid`)
    if (!pre) throw new TRPCError({ code: 'NOT_FOUND', message: 'This booking wasn’t found.' })
    await tx.execute(sql`select 1 from public.courses where id = ${pre.course_id} for share`)
    const [k] = await tx.execute<{ id: string; course_id: number; starts_on: string; sessions: unknown; venue_id: string | null }>(sql`
      select id, course_id, starts_on::text starts_on, sessions, venue_id from public.cohorts where id = ${toCohort}::uuid for update`)
    const locked = await lockOrder(tx, orderId)
    const [o] = await tx.execute<MoveOrder & { waiting: boolean; disputed: boolean }>(sql`
      select ${MOVE_ORDER}, ${waitingOn('o')} waiting, ${disputeOpenOn('o.id')} disputed from public.orders o where o.id = ${orderId}::uuid`)
    if (!o.waiting) throw new TRPCError({ code: 'CONFLICT', message: 'A choice has already been made for this booking.' })
    if (o.disputed) throw new TRPCError({ code: 'CONFLICT', message: 'This payment is disputed with the bank, so the dispute decides it.' })
    if (!k || k.course_id !== o.course_id) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Choose one of this course’s dates.' })
    const [opt] = await optionsFor(tx, o, k.id)
    if (!opt) throw new TRPCError({ code: 'CONFLICT', message: 'That date can’t take this booking now (it may have filled up or changed). Choose another date.' })
    // S2: a move that refunds a difference waits while a refund made in Stripe's dashboard on this payment is unrecorded (nothing written
    // yet; said after the transaction); a move at the same price refunds nothing, so it goes ahead
    if (opt.refundPence > 0) {
      const unrecorded = await unrecordedFor(tx, o.id)
      if (unrecorded) return { unrecorded }
    }
    const from = o.cohort_id
    await tx.execute(sql`update public.orders set cohort_id = ${k.id}::uuid, starts_on = ${k.starts_on}::date,
      date_seen = ${JSON.stringify({ sessions: k.sessions, venueId: k.venue_id })}::jsonb, moved_unit_pence = ${opt.unitPence}, updated_at = now() where id = ${o.id}::uuid`)
    let refundId: string | null = null
    let back: Awaited<ReturnType<typeof approveRefund>> | null = null
    const amount = opt.refundPence
    // a move that refunds money needs our team's refund rights, as any refund does (review of M5-42, #3): checked with the real amount
    if (amount > 0 && by.kind === 'staff' && by.mayRefund && !by.mayRefund(amount)) {
      throw new TRPCError({ code: 'FORBIDDEN', message: `Moving it to this date refunds £${(amount / 100).toFixed(2)}, which needs the refunds switch with a limit that covers it.` })
    }
    if (amount > 0) {
      const [c] = await tx.execute<{ fee: string | null }>(sql`
        select metadata->>'fee' fee from public.activity_log where action = 'cohort.cancelled_with_bookings' and target_id = ${from} order by id limit 1`)
      const [r] = await tx.execute<{ id: string }>(sql`
        insert into public.refunds (order_id, amount_pence, asked_pence, reason, kind, asked_by, status)
        values (${o.id}::uuid, ${amount}, ${amount}, 'Moved to a cheaper date after the date was cancelled', 'refund', 'system', 'requested') returning id`)
      back = await approveRefund(tx, locked, { id: r.id, extraId: null }, amount, { by: by.kind === 'staff' ? by.userId : null, note: null })
      if (c?.fee === 'readtraining') await creditCardFee(tx, locked, r.id, amount)
      refundId = r.id
    }
    await logActivity(tx, {
      actorUserId: by.kind === 'staff' ? by.userId : null, actorIdentity: by.kind === 'staff' ? 'admin' : 'system', organisationId: o.provider_id,
      action: 'order.moved', targetType: 'order', targetId: o.ref,
      metadata: { from, to: k.id, startsOn: k.starts_on, chosenBy: by.kind, ...(amount > 0 ? { pounds: (amount / 100).toFixed(2), refund: refundId } : {}) }, ip: by.kind === 'staff' ? by.ip : null,
    })
    // the bells, with the change: the customer when their email is an account's, and the provider's order roles
    const on = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${k.starts_on}T00:00:00Z`))
    if (o.buyer_user_id) await addNotice(tx, o.buyer_user_id, { kind: 'learner.booking', title: `Moved: ${o.course_title} is now on ${on}`, link: `/account/bookings/${o.ref}` })
    const [g] = await tx.execute<{ name: string }>(sql`select name from public.organisations where id = ${o.provider_id}::uuid`)
    await addNotice(tx, await providerRecipients(tx, o.provider_id, 'provider.orders.view'), { kind: 'provider.booking', title: `${g?.name ?? 'Your provider account'}: booking ${o.ref} for ${o.course_title} moved to ${on}, after its date was cancelled`, link: `/provider/orders/${o.ref}` })
    return { refundId, back, startsOn: k.starts_on, paymentId: o.payment_id }
  })
  if ('unrecorded' in out) return refuseUnrecorded(db, orderId, by, out.unrecorded!)
  // the buyer's "your booking has moved" email (M5-43), once per move: first, so its "we're refunding you the difference" comes before
  // the refund's own emails (outside review #4, #14)
  const { afterOrderMoved } = await import('./dateEmails.mjs')
  await afterOrderMoved(db, orderId)
  if (out.refundId && out.back?.via === 'stripe' && out.back.outsidePence > 0) await sendRefund(db, out.refundId, { wait: true })
  if (out.refundId) await afterRefundChange(db, out.refundId)
  // joining instructions for the new date, each learner once (a moved order's key carries its date: emails.mts sendJoining)
  if (out.paymentId) await sendBookingEmails(db, out.paymentId)
  else await sendStaffJoining(db, orderId)
  return { refundId: out.refundId, startsOn: out.startsOn }
}

// ---- the 14-day step (the daily job) ------------------------------------------------------------------------------------------------
/** The bookings whose 14 days are over (UK days), unchosen, with no open dispute (J1: the dispute decides their money). */
export const lapsedChoices = (db: Writer, limit = 200) => db.execute<{ id: string; ref: string; deadline: string }>(sql`
  select o.id, o.ref, ${choiceDeadline('o')}::text deadline from public.orders o
  where ${waitingOn('o')} and ${choiceDeadline('o')} < ${ukToday()}::date and not ${disputeOpenOn('o.id')}
    -- S2: a refund made in Stripe's dashboard on the payment, unrecorded: skipped until our team records it
    and not ${unrecordedOn('o.id')}
  order by o.created_at, o.id limit ${limit}`)

/** Refunds (or, for a £0 booking, cancels) each booking whose choice lapsed. Once per booking (the order's lock); a missed night catches up. */
export async function refundLapsedChoices(db: typeof Db, until?: Date): Promise<{ checked: number; refunded: number; cancelled: number; failed: number }> {
  const rows = await lapsedChoices(db)
  let refunded = 0, cancelled = 0, failed = 0
  for (const r of rows) {
    if (until && Date.now() > until.getTime()) break
    try {
      const out = await refundCancelledDate(db, r.id, { kind: 'system' })
      if (out.cancelled) cancelled++
      else refunded++
    } catch (e) {
      // chosen at this moment, or a dispute opened: the next night looks again
      if (!(e instanceof TRPCError)) failed++
      if (!(e instanceof TRPCError)) console.error(`cancelled date refund ${r.ref}: ${(e as Error)?.message ?? 'error'}`)
    }
  }
  return { checked: rows.length, refunded, cancelled, failed }
}
