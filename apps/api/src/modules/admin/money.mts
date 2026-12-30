import { randomInt } from 'node:crypto'

import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { disputes, ledgerEntries, orderDelegates, orderExtras, orders, organisations, platformSettings, refunds, sql } from '@readtraining/db'
import { can } from '@readtraining/permissions'

import { logActivity } from '../../lib/activity.mjs'
import { DATE_FROM, DATE_STATE, dateProblem, learnerOnDate, placesBooked, placesBookedSql, type DateProblem, type DateState } from '../../lib/bookings.mjs'
import { termsVersion } from '../../lib/sellers.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { extraReversalOf, reversalOf, splitOf, vatIn, type Money, PAID, leftOf } from '../../lib/money.mjs'
import { howBackOf, returnWalletShare, type HowBack } from '../../lib/wallet.mjs'
import { orderBy, paging, total, window } from '../../lib/paging.mjs'
import { addNotice, providerRecipients } from '../../lib/notifications.mjs'
import { afterAnswer } from '../../lib/notify.mjs'
import { formatPostcode } from '../../lib/postcode.mjs'
import { adminProcedure, createTRPCRouter, refuse } from '../../trpc/trpc.mjs'
import { ukToday } from '../provider/courses.mjs'
import { includedCourses, includedIds, siaCourse, type IncludedCourse, type Tier } from '../provider/plans.mjs'
import { extrasOf } from '../../lib/extras.mjs'
import { afterStaffBooking, REFUND_WHY_SQL, refundWhy } from '../checkout/after.mjs'
import { sendStaffJoining } from '../checkout/emails.mjs'
import { FIRST_AID_NAME, PACKAGE_WORDS, priceOf, shareOut, type QuoteLine } from '../checkout/quote.mjs'
import { defaultCommission } from './commission.mjs'
import { takeOutOfPayouts } from './payouts.mjs'
import { OWN_REASON_ERROR, ownReasonOk, ownRefundRefused, soleRefundApprover } from '../../lib/soleApprover.mjs'
import { disputeOpenOn, isOpenRefund, refundIsOpen } from '../../lib/refundOpen.mjs'
import { bankHolidays } from '../../lib/workingDays.mjs'
import { LATE_OWED } from '../../lib/lateRefund.mjs'
import { unrecordedFor, unrecordedFrom, unrecordedOn, unrecordedWords } from '../../lib/unrecordedRefund.mjs'
import { recordedPart, recordedPartText } from '../../lib/recordedParts.mjs'
import { CANCELLED_DATE_FEE } from '../../lib/cancelledDateFee.mjs'
import { allowed, LIMITS } from '../../lib/rateLimit.mjs'
import { replacedByDateCancelText, choiceDeadline, waitingOn } from '../../lib/cancelledDate.mjs'
import { givenBackLine } from '../../lib/providerMoney.mjs'
import { DISPUTE_FEE, disputeFeeOf, disputeFeePayer, shareAll, stripeStepOf } from '../../lib/disputes.mjs'
import { answerByOf, ourDecision, overdueApprovedBy, overdueAskedBy, sendByOf, tabOf, type RefundTab } from './refundDecision.mjs'
import { workingDaysOver } from '../../lib/workingDays.mjs'
import { RETRY_AFTER_MINUTES, saveStripeOutcome, sendRefund } from './refundSend.mjs'
import { afterCancel, afterRefundChange } from './refundEmails.mjs'
import { afterDisputeChange } from './disputeEmails.mjs'
import { requireStripe } from '../../lib/stripe.mjs'
import { outcomeOf } from '../../lib/stripeRefund.mjs'

// Orders, refunds and disputes (Part B, B4), real in the database, with no payment provider yet. Orders come from staff bookings
// (invoice, payment link or free, as staff do) and test data; every money movement is a ledger entry (lib/money.mts does
// the maths). Refunds and lost disputes are RECORDED: the ledger and the order change, but no money moves until a payment
// provider is connected (the screens say so).
// Rules: anyone who can see orders can ask for a refund; deciding needs the "refunds" switch, never on your own request, and
// above your own limit only a Full admin can approve. Disputes need the "disputes" switch. Everything is logged.

type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]
type Writer = typeof Db | Tx
const fieldError = (field: string, message: string) => new TRPCError({ code: 'BAD_REQUEST', message, cause: Object.assign(new Error(message), { field }) })
const notFound = (what: string) => new TRPCError({ code: 'NOT_FOUND', message: `That ${what} no longer exists.` })
const pence = z.number().int().positive('Enter an amount above £0.').max(100_000_00, 'Enter a smaller amount.')
const text = (min: number, max: number, what: string) => z.string().trim().min(min, `Enter ${what}.`).max(max, `Keep it to ${max} characters or fewer.`)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date, like 2026-11-30.')
// a staff booking's words for a date that can't be sold (lib/bookings.mts dateProblem; `started` never applies to staff)
const STAFF_DATE_PROBLEM: Record<DateProblem, (method: string) => string> = {
  cancelled: () => 'This date has been cancelled. Choose another.',
  finished: () => 'This date has already finished. Choose another.',
  started: () => 'This date has already started. Choose another.',
  course_closed: () => 'Choose one of this provider’s live courses.',
  bookings_off: () => 'This date isn’t taking bookings: its provider has turned bookings off for it.',
  option_closed: (method) => `${method} isn’t taking bookings on this course: its provider has stopped new bookings for it.`,
}

// ---- fees: the payment fee each method pays (platform setting `fees`; 3% card and 6% Klarna until changed) -----------
// and whether checkout offers Klarna ("Pay in 3", M4-52, plan B12), from what amount (`bnplMinPence`, £70 until changed)
export const FEES_KEY = 'fees'
export const DEFAULT_FEES = { cardBps: 300, bnplBps: 600, payoutDay: 28, bnplOn: true, bnplMinPence: 7000, disputeFee: 'off' as (typeof DISPUTE_FEE)[number], cancelledDateFee: 'provider' as (typeof CANCELLED_DATE_FEE)[number] }
export async function fees(db: Writer) {
  const [row] = await db.execute<{ value: typeof DEFAULT_FEES; updated_at: string }>(sql`select value, updated_at from ${platformSettings} where key = ${FEES_KEY}`)
  return { ...DEFAULT_FEES, ...(row?.value ?? {}), changedAt: row ? new Date(row.updated_at).toISOString() : null }
}
export const feeFor = (method: string, f: typeof DEFAULT_FEES) => (method === 'card' || method === 'payment_link' ? f.cardBps : method === 'bnpl' ? f.bnplBps : 0)

// a new reference no order, booking or payout has: RT-2026-123456 (an order), BK-2026-123456 (a learner's booking: one checkout,
// its payment), PO-2026-1234 (a payout)
export async function newRef(db: Writer, prefix: 'RT' | 'BK' | 'PO') {
  for (;;) {
    const ref = `${prefix}-${new Date().getUTCFullYear()}-${prefix === 'PO' ? randomInt(1000, 9999) : randomInt(100000, 999999)}`
    const table = prefix === 'RT' ? sql`public.orders` : prefix === 'BK' ? sql`public.payments` : sql`public.payouts`
    const [hit] = await db.execute(sql`select 1 from ${table} where ref = ${ref}`)
    if (!hit) return ref
  }
}

// ---- an order's money: its purchase split, what has been given back, and what is still open ---------------------------------
type OrderRow = { id: string; ref: string; provider_id: string; gross_pence: number; discount_pence: number; method: string; status: string; fee_bps: number; commission_bps: number; buyer_name: string; course_title: string }
// An order took money only once it is paid (or part refunded since). A checkout still being paid (pending) or one that failed took
// nothing: no refund, dispute, cancellation or split applies to it, and it is left out of every total (plan A10).
export const tookMoney = (o: { status: string }) => (PAID as readonly string[]).includes(o.status)
// an order that holds money, in SQL: the same list as lib/money.mts PAID
const paidSql = (a: string) => sql.raw(`${a}.status in (${PAID.map((s) => `'${s}'`).join(', ')})`)
// what the buyer paid for an order: its price less the discount Read Training paid for (a coupon; plan D4)
const paidOf = (o: { gross_pence: number; discount_pence: number }) => o.gross_pence - o.discount_pence
// cards, Klarna and payment links can be disputed (chargebacks); free, invoice and wallet orders can't
const DISPUTABLE = ['card', 'bnpl', 'payment_link']
// how a payment link ended, by the line its ending logged (cancelLink, endLinkForDate; none, or checkout.hold_ended: its deadline passed)
const LINK_END: Record<string, 'provider' | 'staff' | 'date'> = { 'provider.order_cancelled': 'provider', 'admin.order_link_cancelled': 'staff', 'checkout.link_ended_by_date': 'date' }
// The order's money: its purchase (the full-price split, and the discount Read Training paid), what has been given back (the ledger's
// refunds, cancellation and lost disputes, `back`; `given` is the money the buyer got back: gross less the discount reversed),
// and what can still be asked for.
/**
 * The four sums what is left is worked out from, as SQL columns for the order alias `o` (architecture review L2: the ONE copy, read by
 * moneyOf for one order and by the learner's refundFacts for many): given (the money the buyer got back: the ledger's refunds,
 * cancellation and lost disputes, gross less the discount reversed), open_refunds (asked for and still open, the shared rule) and
 * open_disputes. With the order's paid, lib/money.mts leftOf works out what is left.
 */
export const moneySums = (o: string) => {
  const id = sql.raw(`${o}.id`)
  return sql`(select -coalesce(sum(l.gross_pence - l.discount_pence), 0) from public.ledger_entries l where l.order_id = ${id} and l.type in ('refund', 'cancel', 'dispute'))::int given,
    (select coalesce(sum(r.amount_pence), 0) from public.refunds r where r.order_id = ${id} and ${refundIsOpen('r')})::int open_refunds,
    (select coalesce(sum(d.amount_pence), 0) from public.disputes d where d.order_id = ${id} and d.status = 'open')::int open_disputes`
}
export async function moneyOf(db: Writer, o: OrderRow) {
  const [r] = await db.execute<{ gross: number; discount: number; fee: number; commission: number; provider: number }>(sql`
    select coalesce(sum(gross_pence), 0)::int gross, coalesce(sum(discount_pence), 0)::int discount, coalesce(sum(fee_pence), 0)::int fee,
           coalesce(sum(commission_pence), 0)::int commission, coalesce(sum(provider_pence), 0)::int provider
    from ${ledgerEntries} where order_id = ${o.id}::uuid and ${givenBackLine()}`)
  const [sums] = await db.execute<{ given: number; open_refunds: number; open_disputes: number }>(sql`select ${moneySums('o')} from ${orders} o where o.id = ${o.id}::uuid`)
  const purchase: Money = { ...splitOf(o.gross_pence, o.fee_bps, o.commission_bps), discountPence: o.discount_pence }
  const back: Money = { grossPence: r.gross, discountPence: r.discount, feePence: r.fee, commissionPence: r.commission, providerPence: r.provider }
  const given = sums.given
  // what can still be asked for: what the buyer paid (the price less any discount), less what was given back and what is already
  // asked for or disputed; nothing for an order that took no money
  // never below £0: a Stripe chargeback is recorded in full even with a refund request open (STR-1), which is then to be declined
  const left = leftOf({ status: o.status, paid: paidOf(o), given, openRefunds: sums.open_refunds, openDisputes: sums.open_disputes })
  return { purchase, back, given, openRefunds: sums.open_refunds, openDisputes: sums.open_disputes, paid: paidOf(o), left }
}
/** A booking on a date the provider cancelled, waiting for its customer's choice (M5-41): our team's own Cancel, Start a refund and
 *  approve are refused (review of M5-41, #2), so the money goes through "Refund in full for the customer" (refundCancelledDate), which
 *  gives the card fee credit when its cancellation's setting says so. Inside the caller's transaction, with the order locked. */
export async function refuseWhileChoosing(db: Writer, orderId: string) {
  const [w] = await db.execute<{ waiting: boolean }>(sql`select ${waitingOn('o')} waiting from ${orders} o where o.id = ${orderId}::uuid`)
  if (w?.waiting) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This date was cancelled, so the customer is choosing a full refund or another date. Use “Refund in full for the customer” on this booking instead.' })
}

/** A Stripe chargeback open on the order: Stripe has taken the money and won't refund a disputed payment (decided 15 Dec 2026), so no
 *  refund can go ahead until the dispute is decided. ONE check: our team's approve, the provider's accept (M5-13) and Cancel (M5-15). */
export async function chargebackOpen(db: Writer, orderId: string): Promise<boolean> {
  const [hit] = await db.execute(sql`select 1 from ${disputes} where order_id = ${orderId}::uuid and status = 'open' and stripe_dispute_id is not null limit 1`)
  return Boolean(hit)
}
export const lockOrder = async (tx: Tx, id: string) => {
  const [o] = await tx.execute<OrderRow>(sql`select id, ref, provider_id, gross_pence, discount_pence, method, status, fee_bps, commission_bps, buyer_name, course_title from ${orders} where id = ${id}::uuid for update`)
  if (!o) throw notFound('order')
  return o
}
// How `amount` (pence) given back on an order reaches the buyer. In M4 a refund or cancellation is recorded here and no money moves
// (plan M13): the wallet's share goes back by itself (giveBack, returnWalletShare), and our team pays the rest themselves: refunded
// in Stripe when Stripe charged the online payment (card or Klarna), paid back by bank transfer for a staff booking. `none`: an
// online booking Stripe charged nothing for (all from the wallet, or the 1p–29p Read Training covered), so nothing is paid outside.
// Where the money is, not who booked it (M5-47, A4): a Stripe payment is refunded through Stripe whoever booked it (a staff or
// provider payment link too), so this reads payment_id, never orders.channel.
export async function howBack(db: Writer, orderId: string, amount: number): Promise<HowBack> {
  const [r] = await db.execute<{ wallet_pence: number; paid: number; online: boolean; spent: boolean; returned: number; given: number; charged: boolean }>(sql`
    select o.wallet_pence, o.gross_pence - o.discount_pence paid, o.payment_id is not null online,
      exists (select 1 from public.wallet_entries s where s.payment_id = o.payment_id and s.kind = 'spend') spent,
      (select coalesce(sum(w.amount_pence), 0) from public.wallet_entries w where w.order_id = o.id and w.kind = 'return')::int returned,
      (select -coalesce(sum(l.gross_pence - l.discount_pence), 0) from ${ledgerEntries} l where l.order_id = o.id and l.type in ('refund', 'cancel', 'dispute'))::int given,
      exists (select 1 from public.payments y where y.id = o.payment_id and y.stripe_payment_intent_id is not null and y.amount_pence > 0) charged
    from ${orders} o where o.id = ${orderId}::uuid`)
  if (!r) return { via: 'bank', outside: amount / 100, wallet: 0, outsidePence: amount }
  return howBackOf({ online: r.online, charged: r.charged, spent: r.spent, walletPence: r.wallet_pence, returnedPence: r.returned, paidPence: r.paid, givenPence: r.given }, amount)
}

// Giving back `amount` of what the buyer paid (lib/money.mts reversalOf: the full-price split in the same share, the discount
// undone in proportion, the card fee kept, plan M13) into the ledger, and the order's status from what has now been given back. A
// refund or cancellation of an order paid from the wallet puts the wallet's share back in it (M4-44, lib/wallet.mts); a lost dispute
// is the card's money only.
// `extra`: a refund of one extra on its own (a learner's first aid): its price from the full-price split, no discount part (QA FA14-2)
async function giveBack(tx: Tx, o: OrderRow, type: 'refund' | 'cancel' | 'dispute', amount: number, link: { refundId?: string; disputeId?: string }, note: string | null, by: string | null, extra = false, wallet = true) {
  const m = await moneyOf(tx, o)
  const r = extra ? extraReversalOf(m.purchase, amount, m.back) : reversalOf(m.purchase, amount, m.back)
  await tx.insert(ledgerEntries).values({ type, providerId: o.provider_id, orderId: o.id, ...link, ...r, note, createdBy: by })
  // `wallet` false: a refund made in Stripe's dashboard and recorded here (M5-16) moved the card's money only, so nothing goes to the wallet
  if (type !== 'dispute' && wallet) await returnWalletShare(tx, o.id, paidOf(o), m.given, amount, `${type === 'cancel' ? 'Booking cancelled' : 'Refund'}: ${o.course_title}`, link.refundId ?? null)
  const status = type === 'cancel' ? 'cancelled' : m.given + amount >= paidOf(o) ? 'refunded' : 'part_refunded'
  await tx.execute(sql`update ${orders} set status = ${status}, updated_at = now() where id = ${o.id}::uuid`)
  // the whole booking cancelled or refunded in full: its first aid goes with it (QA FA14-5), so no page says "First aid booked"
  if (status !== 'part_refunded') await tx.execute(sql`update public.order_extras set refunded_at = now() where order_id = ${o.id}::uuid and refunded_at is null`)
  return r
}

/**
 * Approving a refund (M5-41, plan §3.3, I-M9): how the money reaches the buyer, read before it is given back and saved once (M5-15);
 * the ledger reversal and the wallet's share (giveBack); the refund's row approved, or refunded at once when it all went to the wallet
 * or nothing was charged. Inside the caller's transaction, with the order and the refund locked. Our team's decision checks its
 * limits and own-request rule before calling it; the rule's refund (a date the provider cancelled: T7) calls it with `by: null`.
 */
export async function approveRefund(tx: Tx, o: OrderRow, r: { id: string; extraId: string | null }, amount: number, opts: { by: string | null; note: string | null }): Promise<HowBack> {
  const back = await howBack(tx, o.id, amount)
  await giveBack(tx, o, 'refund', amount, { refundId: r.id }, opts.note, opts.by, Boolean(r.extraId))
  // one learner's first aid refunded on its own: that extra shows refunded wherever the order is shown
  if (r.extraId) await tx.execute(sql`update public.order_extras set refunded_at = now() where id = ${r.extraId}::uuid`)
  // all of it to the wallet, or nothing was charged: it is back already
  const done = back.via === 'none'
  await tx.execute(sql`update ${refunds} set status = ${done ? 'refunded' : 'approved'}, amount_pence = ${amount}, decided_by = ${opts.by}::uuid, decided_at = now(),
    decision_note = ${opts.note}, back_via = ${back.via}, back_outside_pence = ${back.outsidePence}, refunded_at = ${done ? sql`now()` : sql`null`} where id = ${r.id}::uuid`)
  return back
}

/**
 * A dispute lost on a booking waiting for its choice (outside review #3): the bank decided for the customer. When it returned only part
 * of what they paid, the rest is still theirs (they were promised a full refund: the review of 8dcb5a9), so it is refunded by the rule,
 * as their own choice would be (a system refund, approveRefund by nobody, the card fee credit by the cancellation's setting), logged
 * refund.date_cancelled with chosenBy 'dispute_lost' and the dispute; the card's part goes to Stripe and the emails after the commit
 * (disputeEmails afterDisputeChange). Only when nothing is left is the booking closed with nothing more given back, and the customer
 * told (afterChoiceClosed). One refunded in full by the loss is no longer waiting, so nothing happens to it. Inside the caller's
 * transaction, with the order locked. Returns the rest's refund, when it made one.
 */
export async function closeWaitingAfterLostDispute(tx: Tx, o: OrderRow, disputeId: string): Promise<string | null> {
  const [w] = await tx.execute<{ waiting: boolean; cohort_id: string | null }>(sql`select ${waitingOn('o')} waiting, o.cohort_id from ${orders} o where o.id = ${o.id}::uuid`)
  if (!w?.waiting) return null
  const [now] = await tx.execute<OrderRow>(sql`select id, ref, provider_id, gross_pence, discount_pence, method, status, fee_bps, commission_bps, buyer_name, course_title from ${orders} where id = ${o.id}::uuid`)
  const m = await moneyOf(tx, now)
  if (m.left > 0) {
    const [c] = await tx.execute<{ fee: string | null }>(sql`select metadata->>'fee' fee from public.activity_log where action = 'cohort.cancelled_with_bookings' and target_id = ${w.cohort_id} order by id limit 1`)
    const [r] = await tx.execute<{ id: string }>(sql`
      insert into public.refunds (order_id, amount_pence, asked_pence, reason, kind, asked_by, status)
      values (${now.id}::uuid, ${m.left}, ${m.left}, 'The rest of your money, after the bank’s decision on your dispute', 'refund', 'system', 'requested') returning id`)
    const back = await approveRefund(tx, now, { id: r.id, extraId: null }, m.left, { by: null, note: null })
    if (c?.fee === 'readtraining') await creditCardFee(tx, now, r.id, m.left)
    await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: o.provider_id, action: 'refund.date_cancelled', targetType: 'order', targetId: o.ref,
      metadata: { pounds: (m.left / 100).toFixed(2), chosenBy: 'dispute_lost', dispute: disputeId, back: back.via, refund: r.id, fee: c?.fee ?? 'provider' }, ip: null })
    return r.id
  }
  await cancelFreeOrder(tx, now, 'The bank decided the dispute for the customer after the date was cancelled')
  await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: o.provider_id, action: 'order.cancelled_date_closed', targetType: 'order', targetId: o.ref, metadata: { why: 'dispute_lost' }, ip: null })
  // the customer's bell, with the change (the user, 22 Dec)
  const [b] = await tx.execute<{ buyer_user_id: string | null }>(sql`select buyer_user_id from ${orders} where id = ${o.id}::uuid`)
  if (b?.buyer_user_id) await addNotice(tx, b.buyer_user_id, { kind: 'learner.booking', title: `Booking closed: ${o.course_title}. Your bank returned your payment`, link: `/account/bookings/${o.ref}` })
  return null
}

/** A £0 booking ended with nothing to give back (our team's Cancel, and a cancelled date whose buyer chose nothing: M5-41, I-H4): its
 *  purchase line's provider share reversed when it has one, so it is never left "not delivered" for ever. */
export async function cancelFreeOrder(tx: Tx, o: OrderRow, note: string | null, by: string | null = null) {
  const m = await moneyOf(tx, o)
  if (m.purchase.grossPence + m.back.grossPence > 0) await giveBack(tx, o, 'cancel', 0, {}, note, by)
  else await tx.execute(sql`update ${orders} set status = 'cancelled', updated_at = now() where id = ${o.id}::uuid`)
}

/**
 * The card fee on a refund for a date the provider cancelled, when that cancellation's setting was "Read Training pays" (C4, plan
 * §3.4): a refund never gives the fee back (plan M13), so it would come off the provider's share; this credits the provider that share
 * as one adjustment carrying the refund and its order, once per refund (checked under the refund's lock, which the caller holds).
 */
export async function creditCardFee(tx: Tx, o: OrderRow, refundId: string, amount: number) {
  const [had] = await tx.execute(sql`select 1 from ${ledgerEntries} where type = 'adjust' and refund_id = ${refundId}::uuid limit 1`)
  if (had) return
  const m = await moneyOf(tx, o)
  const share = m.paid > 0 ? Math.round((m.purchase.feePence * amount) / m.paid) : 0
  if (share <= 0) return
  await tx.insert(ledgerEntries).values({ type: 'adjust', providerId: o.provider_id, orderId: o.id, refundId, providerPence: share, note: 'Card fee on a refund for a cancelled date: paid by ReadTraining', createdBy: null })
}

// pending (a checkout still being paid) and failed have their own tabs; "All" (no status) is every order that was paid at some point
const ORDER_STATUS = ['paid', 'part_refunded', 'refunded', 'cancelled', 'pending', 'failed'] as const
const ORDER_SORT = { booked: sql`o.created_at`, ref: sql`o.ref`, buyer: sql`lower(o.buyer_name)`, total: sql`(o.gross_pence - o.discount_pence)`, status: sql`o.status::text` }
const who = (alias: string) => sql.raw(`(select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from public.profiles p where p.id = ${alias})`)
// who booked an order: our staff member's name; a provider's own booking: its member's name, or their email when the profile has none
// (as the provider's Team page lists them), so a member still on the team never reads as a former one
const bookerName = `(select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from public.profiles p where p.id = o.booked_by)`
const bookerOf = sql.raw(`(case when o.channel = 'provider' then coalesce(${bookerName}, (select u.email from auth.users u where u.id = o.booked_by)) else ${bookerName} end)`)

// A typed search as an ilike pattern: the words anywhere, with \ % _ taken literally (the money lists: orders, refunds, disputes)
const likeOf = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

export const ordersRouter = createTRPCRouter({
  // Newest first, a page at a time; search by reference, buyer or course; filter by status or provider.
  list: adminProcedure('admin.orders.view')
    .input(
      z.object({
        q: z.string().trim().max(120).optional(),
        status: z.enum(ORDER_STATUS).optional(),
        // who booked it (orders.channel, M5-47): online, at the checkout (M4-26); staff, our team; provider, the provider's own (M5-37).
        // The page offers only the channels that have orders (`channels` below)
        channel: z.enum(['online', 'staff', 'provider']).optional(),
        providerId: z.string().uuid().optional(),
        sort: z.enum(['booked', 'ref', 'buyer', 'total', 'status']).default('booked'),
        ...paging,
      }),
    )
    .query(async ({ ctx, input }) => {
      // `filters`: everything but the status tab, which the tab counts are split by
      const filters = [sql`true`]
      if (input.providerId) filters.push(sql`o.provider_id = ${input.providerId}::uuid`)
      if (input.channel) filters.push(sql`o.channel = ${input.channel}`)
      if (input.q) {
        const like = likeOf(input.q)
        // the payment's reference too (BK-…: an online booking, which the customer quotes)
        filters.push(sql`(o.ref ilike ${like} or o.buyer_name ilike ${like} or o.buyer_email ilike ${like} or o.course_title ilike ${like} or coalesce(o.buyer_company, '') ilike ${like}
          or exists (select 1 from public.payments pm where pm.id = o.payment_id and pm.ref ilike ${like}))`)
      }
      const byTab = sql.join(filters, sql` and `)
      const where = [...filters, input.status ? sql`o.status = ${input.status}` : sql`o.status not in ('pending', 'failed')`]
      // left: what can still be asked for, as moneyOf works it out (for the row's ⋯ menu: refund and dispute)
      const rows = await ctx.db.execute<{ id: string; ref: string; total: number; buyer_name: string; buyer_email: string; buyer_company: string | null; course_title: string; starts_on: string | null; quantity: number; gross_pence: number; paid_pence: number; given: number; open_refunds: number; open_disputes: number; method: string; status: string; created_at: string; provider: string; channel: string; booked_by: string | null; payment_ref: string | null; open_case: boolean; choosing: boolean }>(sql`
        select o.id, o.ref, ${total} total, o.buyer_name, o.buyer_email, o.buyer_company, o.course_title, to_char(o.starts_on, 'YYYY-MM-DD') starts_on, o.quantity,
               o.gross_pence, o.gross_pence - o.discount_pence paid_pence, o.method, o.status, o.created_at, g.name provider, o.channel, ${bookerOf} booked_by,
               (select pm.ref from public.payments pm where pm.id = o.payment_id) payment_ref,
               -- what is left (its Refund / Dispute in the row's menu): the shared sums here, worked out by leftOf below (L2)
               ${moneySums('o')},
               (exists (select 1 from ${refunds} r where r.order_id = o.id and ${refundIsOpen('r')}) or exists (select 1 from ${disputes} d where d.order_id = o.id and d.status = 'open')) open_case,
               -- waiting for the customer's choice on a cancelled date: the row's menu hides Request refund and Cancel, as the order page does
               ${waitingOn('o')} choosing
        from ${orders} o join ${organisations} g on g.id = o.provider_id
        where ${sql.join(where, sql` and `)}
        order by ${orderBy(ORDER_SORT[input.sort], input.dir, sql`o.id`)} ${window(input.page, input.limit)}`)
      const [counts] = await ctx.db.execute<Record<(typeof ORDER_STATUS)[number] | 'all', number>>(sql`
        select count(*) filter (where status not in ('pending', 'failed'))::int "all", count(*) filter (where status = 'paid')::int paid,
               count(*) filter (where status = 'part_refunded')::int part_refunded, count(*) filter (where status = 'refunded')::int refunded,
               count(*) filter (where status = 'cancelled')::int cancelled, count(*) filter (where status = 'pending')::int pending,
               count(*) filter (where status = 'failed')::int failed from ${orders} o where ${byTab}`)
      // the channels that have orders, so the Booked by filter offers no choice that can only show "No orders" (M5-08)
      // (three "is there one" checks, which stay instant however many orders there are)
      const [offer] = await ctx.db.execute<{ online: boolean; staff: boolean; provider: boolean }>(sql`
        select exists (select 1 from ${orders} where channel = 'online' and status not in ('pending', 'failed')) online,
               -- our team's and the providers' orders waiting on a payment link count too (M5-38), so the Pending tab can show them alone
               exists (select 1 from ${orders} where channel = 'staff' and status <> 'failed') staff,
               exists (select 1 from ${orders} where channel = 'provider' and status <> 'failed') provider`)
      return {
        counts,
        channels: (['online', 'staff', 'provider'] as const).filter((c) => offer?.[c]),
        total: rows[0]?.total ?? 0,
        orders: rows.map((r) => ({ id: r.id, ref: r.ref, buyer: { name: r.buyer_name, email: r.buyer_email, company: r.buyer_company }, course: r.course_title, startsOn: r.starts_on, quantity: r.quantity, gross: r.gross_pence / 100, paid: r.paid_pence / 100, tookMoney: tookMoney(r), left: leftOf({ status: r.status, paid: r.paid_pence, given: r.given, openRefunds: r.open_refunds, openDisputes: r.open_disputes }) / 100, disputable: Math.max(0, r.paid_pence - r.given - r.open_disputes) / 100, choosing: r.choosing, method: r.method, status: r.status, at: new Date(r.created_at).toISOString(), provider: r.provider, channel: r.channel, bookedBy: r.booked_by, paymentRef: r.payment_ref, openCase: r.open_case })),
      }
    }),

  // The dashboard's money numbers: orders and sales in the last 7 days (bookings that were paid and still stand, at what was paid),
  // and what waits for a decision.
  summary: adminProcedure('admin.orders.view').query(async ({ ctx }) => {
    const today = ukToday()
    const holidays = (await bankHolidays()).days
    const cut = overdueAskedBy(today, holidays)
    const [r] = await ctx.db.execute<{ orders: number; sales: number; refunds: number; disputes: number; overdue: number; payouts: number; overdue_refunds: number }>(sql`
      select (select count(*) from ${orders} o where o.created_at > now() - interval '7 days' and ${paidSql('o')})::int orders,
             (select coalesce(sum(o.gross_pence - o.discount_pence), 0) from ${orders} o where o.created_at > now() - interval '7 days' and ${paidSql('o')})::int sales,
             -- refunds needing our team (M5-15, M5-16 Q2): to decide, failed, bank transfers to send and refunds made in Stripe's dashboard
             -- not recorded yet; never those still with the provider
             (select count(*) from ${REFUND_FROM} where ${tabSql(cut)} in ('decide', 'failed') or (${tabSql(cut)} = 'refunding' and r.back_via = 'bank'))::int
               + (select count(*) from ${UNRECORDED})::int + (select count(*) from ${LATE_OWED})::int refunds,
             (select count(*) from ${disputes} where status = 'open')::int disputes,
             (select count(*) from ${disputes} where status = 'open' and evidence_due < (now() at time zone 'Europe/London')::date)::int overdue,
             (select count(*) from public.payouts where status = 'draft')::int payouts,
             -- the overdue requests (To decide) and the bank refunds not sent in time (Refunding): the two tabs' overdue counts together
             (select count(*) from ${REFUND_FROM} where ${overdueSql(overdueCuts(today, holidays))})::int overdue_refunds`)
    return { orders: r.orders, sales: r.sales / 100, refunds: r.refunds, refundsOverdue: r.overdue_refunds, disputes: r.disputes, disputesOverdue: r.overdue, payoutsToApprove: r.payouts }
  }),

  // One order with everything about its money: the split, every ledger entry, refunds and disputes.
  get: adminProcedure('admin.orders.view')
    .input(z.object({ ref: z.string().max(40) }))
    .query(async ({ ctx, input }) => {
      const [o] = await ctx.db.execute<OrderRow & { channel: string; vat_pence: number; coupon_code: string | null; package_name: string | null; package_includes: { id: number; name: string; dated: boolean }[] | null; buyer_email: string; buyer_company: string | null; buyer_user_id: string | null; course_id: number; starts_on: string | null; quantity: number; unit_pence: number; note: string | null; created_at: string; provider: string; provider_slug: string; booked_by: string | null; course_found: boolean
        payment_id: string | null; saver_pence: number; wallet_pence: number; buyer_phone: string | null; billing_line1: string | null; billing_city: string | null; billing_postcode: string | null; company_role: string | null; company_size: string | null
        seller_name: string | null; seller_vat_number: string | null; seller_city: string | null; provider_terms_id: string | null; cohort_id: string | null; self_paced: boolean; choosing: boolean; choice_by: string | null }>(sql`
        select o.*, to_char(o.starts_on, 'YYYY-MM-DD') starts_on, g.name provider, g.slug provider_slug, ${bookerOf} booked_by,
               exists (select 1 from public.courses c where c.id = o.course_id) course_found,
               ${waitingOn('o')} choosing, ${choiceDeadline('o')}::text choice_by
        from ${orders} o join ${organisations} g on g.id = o.provider_id where o.ref = ${input.ref}`)
      if (!o) throw notFound('order')
      const m = await moneyOf(ctx.db, o)
      // an online booking (M4-26): its payment (the whole basket), the other orders in it, and its learners
      const [pay] = o.payment_id
        ? await ctx.db.execute<{ ref: string; status: string; refund_why: string | null; amount_pence: number; wallet_pence: number; discount_pence: number; paid_at: string | null; hold_expires_at: string | null; stripe_payment_intent_id: string | null; stripe_charge_id: string | null; livemode: boolean | null; created_at: string; link_end: string | null }>(sql`
            select ref, status::text status, case when status = 'refunded' then ${REFUND_WHY_SQL} end refund_why, amount_pence, wallet_pence, discount_pence, paid_at, hold_expires_at, stripe_payment_intent_id, stripe_charge_id, livemode, created_at,
              -- how a payment link ended (its sender's Cancel, its date cancelled, or its deadline), from the line each ending logs
              (select a.action from public.activity_log a where a.target_type = 'payment' and a.target_id = p.ref
                 and a.action in ('provider.order_cancelled', 'admin.order_link_cancelled', 'checkout.link_ended_by_date', 'checkout.hold_ended') order by a.at desc, a.id desc limit 1) link_end
            from public.payments p where id = ${o.payment_id}::uuid`)
        : []
      const siblings = o.payment_id
        ? await ctx.db.execute<{ ref: string; course_title: string; provider: string; gross_pence: number; discount_pence: number; status: string; method: string }>(sql`
            select x.ref, x.course_title, g.name provider, x.gross_pence, x.discount_pence, x.status::text status, x.method from ${orders} x join ${organisations} g on g.id = x.provider_id
            where x.payment_id = ${o.payment_id}::uuid and x.id <> ${o.id}::uuid order by x.ref`)
        : []
      const learners = await ctx.db.execute<{ first_name: string; last_name: string; email: string; phone: string | null; first_aid: 'have' | 'need' | null; first_aid_ref: string | null }>(sql`
        select d.first_name, d.last_name, d.email, d.phone, d.first_aid,
          (select x.ref from public.order_extras x where x.delegate_id = d.id and x.refunded_at is null limit 1) first_aid_ref
        from public.order_delegates d where d.order_id = ${o.id}::uuid order by lower(d.first_name), lower(d.last_name), d.id`)
      const [terms] = o.provider_terms_id ? await ctx.db.execute<{ created_at: string }>(sql`select created_at from public.provider_terms where id = ${o.provider_terms_id}::uuid`) : []
      const ledger = await ctx.db.execute<{ id: number; at: string; type: string; gross_pence: number; discount_pence: number; fee_pence: number; commission_pence: number; provider_pence: number; note: string | null; by: string | null }>(sql`
        select l.id, l.at, l.type, l.gross_pence, l.discount_pence, l.fee_pence, l.commission_pence, l.provider_pence, l.note, ${who('l.created_by')} as "by"
        from ${ledgerEntries} l where l.order_id = ${o.id}::uuid order by l.at, l.id`)
      const refundRows = await ctx.db.execute<RefundRow>(sql`select ${REFUND_FIELDS}, ${moneySums('o')} from ${REFUND_FROM} where r.order_id = ${o.id}::uuid order by r.created_at desc`)
      const holidays = (await bankHolidays()).days
      const disputeRows = await ctx.db.execute<{ id: string; amount_pence: number; reason: string; status: string; evidence_due: string; created_at: string; closed_at: string | null }>(sql`
        select id, amount_pence, reason, status, to_char(evidence_due, 'YYYY-MM-DD') evidence_due, created_at, closed_at from ${disputes} where order_id = ${o.id}::uuid order by created_at desc`)
      const p = (n: number) => n / 100
      return {
        id: o.id,
        ref: o.ref,
        status: o.status,
        // its date was cancelled by the provider (M5-41): waiting for the customer's choice until this UK day; our team may choose for them
        choice: o.choosing ? { by: o.choice_by } : null,
        // tookMoney: it still holds money (paid, or part refunded), so it can be refunded, disputed or cancelled; unpaid: a checkout
        // still being paid, or one that failed, which never took money (no split or history to show). A refunded or cancelled order
        // is neither: it was paid, and its history stays.
        tookMoney: tookMoney(o),
        unpaid: o.status === 'pending' || o.status === 'failed',
        method: o.method,
        // a payment link that ended unpaid: how (cancelled by the provider or our team, its date cancelled, or not paid by its deadline),
        // so our team's page never words it as a failed card payment (QA, UI round after the push, #4)
        linkEnd: o.method === 'payment_link' && o.status === 'failed' && pay && ['failed', 'cancelled'].includes(pay.status) ? LINK_END[pay.link_end ?? ''] ?? 'expired' : null,
        at: new Date(o.created_at).toISOString(),
        buyer: { name: o.buyer_name, email: o.buyer_email, company: o.buyer_company, accountId: o.buyer_user_id },
        // `found`: the course is still in the catalogue (its admin page opens); the order keeps its title either way
        course: { id: o.course_id, title: o.course_title, startsOn: o.starts_on, found: o.course_found },
        provider: { id: o.provider_id, name: o.provider, slug: o.provider_slug },
        quantity: o.quantity,
        unit: p(o.unit_pence),
        // the price, the discount Read Training paid for (a coupon), what the buyer paid, the VAT inside the price, the code and package
        price: p(o.gross_pence),
        discount: p(o.discount_pence),
        paid: p(m.paid),
        vat: p(o.vat_pence),
        coupon: o.coupon_code,
        packageName: o.package_name,
        packageIncludes: o.package_includes ?? null,
        rates: { feePercent: o.fee_bps / 100, commissionPercent: o.commission_bps / 100 },
        split: { gross: p(m.purchase.grossPence), fee: p(m.purchase.feePence), commission: p(m.purchase.commissionPence), provider: p(m.purchase.providerPence) },
        // given back: the money the buyer got back, and what came off the provider's share for it (on the full price, with the fee)
        given: { gross: p(m.given), provider: p(-m.back.providerPence) },
        left: p(m.left),
        // what a bank dispute can be recorded for: an open refund request doesn't lower it (the bank has taken the money; that request is
        // to be declined), as for Stripe's own disputes (outside review #4, #17)
        disputable: p(Math.max(0, m.paid - m.given - m.openDisputes)),
        channel: o.channel,
        bookedBy: o.booked_by,
        note: o.note,
        // the date the places are on (its page in the admin is the provider's Dates)
        cohortId: o.cohort_id,
        // a paid booking with no date that isn't a self-paced place: "date to be arranged", given its date with setDate (its provider
        // is paid once that date has passed, decided 10 Dec)
        toArrange: tookMoney(o) && !o.cohort_id && !o.starts_on && !o.self_paced,
        // the discount's two parts (both Read Training's, plan D4): Skill Saver, and the coupon (and any pennies it covered, M16)
        saver: p(o.saver_pence),
        couponOff: p(o.discount_pence - o.saver_pence),
        // the part of what the customer paid that came from their wallet credit (W2: the provider is paid in full)
        wallet: p(o.wallet_pence),
        contact: { phone: o.buyer_phone, address: [o.billing_line1, o.billing_city, o.billing_postcode].filter(Boolean).join(', ') || null, companyRole: o.company_role, companySize: o.company_size },
        learners: learners.map((l) => ({ name: `${l.first_name} ${l.last_name}`.trim(), email: l.email, phone: l.phone, firstAid: l.first_aid, firstAidRef: l.first_aid_ref })),
        // first aid bought for learners who needed it (decided 14 Dec 2026), each with its reference, price and whether refunded
        extras: ((await extrasOf(ctx.db, [o.id])).get(o.id) ?? []).map((x) => ({ ref: x.ref, name: x.name, learner: x.learner ?? `Place ${x.place}`, price: x.pricePence / 100, refunded: x.refunded })),
        // the seller as it stood on the day, for the customer's receipt (plan R1); null for a staff booking or an older order
        seller: o.seller_name ? { name: o.seller_name, city: o.seller_city, vatNumber: o.seller_vat_number, ownTerms: Boolean(o.provider_terms_id), termsAt: terms ? new Date(terms.created_at).toISOString() : null } : null,
        // the online payment (the whole basket: one Stripe payment for every provider's order in it); null for a staff booking
        payment: pay
          ? {
              ref: pay.ref,
              // a late payment refunded in full: why (the places gone, a learner already on the date, the date changed…), worded on the page
              refundWhy: pay.status === 'refunded' ? refundWhy(pay.refund_why) : null,
              status: pay.status,
              at: new Date(pay.created_at).toISOString(),
              paidAt: pay.paid_at && new Date(pay.paid_at).toISOString(),
              // a pending payment holds its places until then (B4–B5); after it, they are free again
              holdUntil: pay.hold_expires_at && new Date(pay.hold_expires_at).toISOString(),
              charged: p(pay.amount_pence),
              wallet: p(pay.wallet_pence),
              discount: p(pay.discount_pence),
              intentId: pay.stripe_payment_intent_id,
              chargeId: pay.stripe_charge_id,
              livemode: pay.livemode,
              others: siblings.map((x) => ({ ref: x.ref, course: x.course_title, provider: x.provider, paid: p(x.gross_pence - x.discount_pence), status: x.status, method: x.method })),
            }
          : null,
        ledger: ledger.map((l) => ({ id: Number(l.id), at: new Date(l.at).toISOString(), type: l.type, gross: p(l.gross_pence), discount: p(l.discount_pence), fee: p(l.fee_pence), commission: p(l.commission_pence), provider: p(l.provider_pence), note: l.note, by: l.by })),
        // a refund still to decide says how its money would reach the buyer (howBack); so does cancelling what is left
        refunds: await Promise.all(refundRows.map((r) => refundOut(ctx.db, ctx.actor, ctx.user.id, r, ukToday(), holidays))),
        cancelBack: tookMoney(o) && m.paid > m.given ? await howBack(ctx.db, o.id, m.paid - m.given) : null,
        disputes: disputeRows.map((d) => ({ id: d.id, amount: p(d.amount_pence), reason: d.reason, status: d.status, evidenceDue: d.evidence_due, at: new Date(d.created_at).toISOString(), closedAt: d.closed_at && new Date(d.closed_at).toISOString() })),
      }
    }),

  // The dates a staff booking can be for (the booking form's Date list): a provider course's dates that can be sold now or are under
  // way, by the same rules as learners' checkout (dateProblem in lib/bookings.mts, with a date under way allowed for staff),
  // soonest first, with the places left. `book` checks every one of these again under the date's lock.
  bookingDates: adminProcedure('admin.orders.book')
    .input(z.object({ courseId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const today = ukToday()
      // (not cancelled and not finished only narrows the list to read; dateProblem decides)
      const rows = await ctx.db.execute<DateState & { taken: number; venue: string | null; city: string | null; price_pence: number; was_price_pence: number | null; tiers: Tier[] | null }>(sql`
        select ${DATE_STATE}, ${placesBookedSql(sql`k.id`)} taken, v.name venue, v.city, k.price_pence, k.was_price_pence, p.tiers
        from ${DATE_FROM} left join public.venues v on v.id = k.venue_id left join public.price_plans p on p.id = k.plan_id
        where k.course_id = ${input.courseId} and k.cancelled_at is null and k.ends_on >= ${today}::date
        order by k.starts_on, k.created_at
        limit 200`)
      // the course's first aid price on its classroom dates when it is an SIA licence course (each learner is asked on such a date)
      const [c] = await ctx.db.execute<{ first_aid_pence: number | null; sia: boolean }>(sql`select c.first_aid_pence, coalesce(${siaCourse('c')}, false) sia from public.courses c where c.id = ${input.courseId}`)
      const open = rows.filter((r) => !dateProblem(r, today, { startedOk: true }))
      const included = await includedCourses(ctx.db, includedIds(open.map((r) => r.tiers)))
      return open.map((r) => ({ id: r.id, method: r.method, startsOn: r.starts_on, endsOn: r.ends_on, placesLeft: Math.max(0, r.capacity - r.taken), capacity: r.capacity, place: r.venue ? [r.venue, r.city].filter(Boolean).join(', ') : null,
        // the date's price a place (on a plan, its cheapest package, as the course page's "From"): the form starts from it
        pricePence: r.price_pence,
        // sold in packages: each with its price, what it includes and whether it includes first aid (the checkout's own rule)
        packages: packagesOf(r.tiers, { pricePence: r.price_pence, wasPricePence: r.was_price_pence, sia: Boolean(c?.sia) }, included),
        firstAid: r.method === 'classroom' && Boolean(c?.sia), firstAidPence: r.method === 'classroom' && c?.sia ? (c.first_aid_pence ?? null) : null }))
    }),

  // A course's self-paced option for Book for a customer (no date chosen): whether it takes bookings, its price, and its packages when
  // it is sold in them. Without one, a booking with no date is a date to be arranged.
  bookingSelfPaced: adminProcedure('admin.orders.book')
    .input(z.object({ courseId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const [c] = await ctx.db.execute<{ offered: boolean; closed: boolean; price_pence: number | null; tiers: Tier[] | null; sia: boolean; classroom: boolean; first_aid_pence: number | null }>(sql`
        select 'self-paced' = any(coalesce(c.methods, '{}')) offered, 'self-paced' = any(c.closed_methods) closed, c.price_pence, p.tiers, coalesce(${siaCourse('c')}, false) sia,
               'classroom' = any(coalesce(c.methods, '{}')) classroom, c.first_aid_pence
        from public.courses c left join public.price_plans p on p.id = c.plan_id where c.id = ${input.courseId}`)
      // without a self-paced option a booking with no date is a date to be arranged: on an SIA course taught in a classroom it asks
      // each learner's first aid answer (decided 15 Dec 2026), with the course's first aid price
      const arranged = { firstAid: Boolean(c?.sia && c.classroom), firstAidPence: c?.sia && c.classroom ? (c.first_aid_pence ?? null) : null }
      if (!c?.offered || c.closed) return { selfPaced: false, pricePence: null, packages: null, arranged }
      return { selfPaced: true, pricePence: c.price_pence, packages: packagesOf(c.tiers, { pricePence: c.price_pence, wasPricePence: null, sia: c.sia }, await includedCourses(ctx.db, includedIds([c.tiers]))), arranged: { firstAid: false, firstAidPence: null } }
    }),

  // A "date to be arranged" booking given its date (decided 10 Dec): one of its course's dates that can be sold to staff, with room
  // for its places, checked under the same locks as a staff booking (the course, then the date). The order then belongs to that
  // date: its places count against it, and its provider is paid once its last day has passed. Logged; nothing else changes.
  // A booking on a date the provider cancelled (M5-41): our team chooses the full refund for the customer (the rule's refund, outside
  // the admins' limits: T7), logged as the admin. Another date comes with M5-42.
  chooseRefund: adminProcedure('admin.refunds.decide')
    .input(z.object({ orderId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const { refundCancelledDate } = await import('../checkout/dateChoice.mjs')
      await refundCancelledDate(ctx.db, input.orderId, { kind: 'staff', userId: ctx.user.id, ip: ctx.ip })
      return { ok: true }
    }),

  // ... or moves it to another of the course's dates for them (M5-42; only a booking on a cancelled date, the user 22 Dec), at the same
  // price or cheaper, the difference refunded by the rule. The dates it can move to, then the move, logged as the admin.
  moveOptions: adminProcedure('admin.orders.book')
    .input(z.object({ orderId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const { moveOptions } = await import('../checkout/dateChoice.mjs')
      return moveOptions(ctx.db, input.orderId)
    }),
  chooseMove: adminProcedure('admin.orders.book')
    .input(z.object({ orderId: z.string().uuid(), cohortId: z.string().uuid('Choose a date.') }))
    .mutation(async ({ ctx, input, path }) => {
      const { moveCancelledDate, moveOptions } = await import('../checkout/dateChoice.mjs')
      // a cheaper date refunds the difference: that needs the refunds switch with a limit covering it (review of M5-42, #3), as any refund
      const mayRefund = (pence: number) => can(ctx.actor, 'admin.refunds.decide', { amountPence: pence })
      const opt = (await moveOptions(ctx.db, input.orderId)).find((x) => x.cohortId === input.cohortId)
      if (opt && opt.refundPence > 0 && !mayRefund(opt.refundPence)) {
        const [o] = await ctx.db.execute<{ provider_id: string }>(sql`select provider_id from ${orders} where id = ${input.orderId}::uuid`)
        await refuse(ctx, 'admin.refunds.decide', o?.provider_id ?? null, path).catch(() => {
          throw new TRPCError({ code: 'FORBIDDEN', message: `Moving it to this date refunds £${(opt.refundPence / 100).toFixed(2)}, which needs the refunds switch with a limit that covers it.` })
        })
      }
      return moveCancelledDate(ctx.db, input.orderId, input.cohortId, { kind: 'staff', userId: ctx.user.id, ip: ctx.ip, mayRefund })
    }),

  setDate: adminProcedure('admin.orders.book')
    .input(z.object({ orderId: z.string().uuid(), cohortId: z.string().uuid('Choose a date.') }))
    .mutation(async ({ ctx, input }) => {
      const set = await ctx.db.transaction(async (tx) => {
        const [o] = await tx.execute<{ id: string; ref: string; provider_id: string; course_id: number; course_title: string; status: string; quantity: number; cohort_id: string | null; starts_on: string | null; self_paced: boolean; buyer_user_id: string | null }>(sql`
          select id, ref, provider_id, course_id, course_title, status, quantity, cohort_id, starts_on, self_paced, buyer_user_id from ${orders} where id = ${input.orderId}::uuid`)
        if (!o) throw notFound('order')
        await tx.execute(sql`select 1 from public.courses where id = ${o.course_id} for share`)
        const [k] = await tx.execute<DateState>(sql`select ${DATE_STATE} from ${DATE_FROM} where k.id = ${input.cohortId}::uuid for update of k`)
        const [now] = await tx.execute<{ status: string; cohort_id: string | null; starts_on: string | null; self_paced: boolean }>(sql`
          select status, cohort_id, starts_on, self_paced from ${orders} where id = ${o.id}::uuid for update`)
        if (!tookMoney(now) || now.cohort_id || now.starts_on || now.self_paced) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'This booking already has its date, or isn’t a booking with a date to be arranged.' })
        }
        if (!k || k.course_id !== o.course_id) throw fieldError('cohortId', 'Choose one of this course’s dates.')
        // first aid is for classroom dates (decided 15 Dec 2026): a booking whose learners answered it, or bought it, takes one
        const [aid] = await tx.execute<{ asked: boolean }>(sql`
          select exists (select 1 from public.order_delegates d where d.order_id = ${o.id}::uuid and d.first_aid is not null)
              or exists (select 1 from public.order_extras x where x.order_id = ${o.id}::uuid) asked`)
        if (aid?.asked && k.method !== 'classroom') throw fieldError('cohortId', 'This booking includes first aid, so choose a classroom date.')
        const problem = dateProblem(k, ukToday(), { startedOk: true })
        if (problem) throw fieldError('cohortId', STAFF_DATE_PROBLEM[problem](k.method_name ?? k.method))
        const left = k.capacity - (await placesBooked(tx, input.cohortId))
        if (o.quantity > left) throw fieldError('cohortId', left > 0 ? `Only ${left} ${left === 1 ? 'place is' : 'places are'} left on this date.` : 'This date is full. Choose another.')
        // one person once per date, as the checkout, our team's booking and the move check it (QA FT-2; the user 22 Dec, with M5-42), read
        // under the date's lock
        const learners = await tx.execute<{ email: string; first_name: string; last_name: string }>(sql`select lower(email) email, first_name, last_name from public.order_delegates where order_id = ${o.id}::uuid`)
        const taken = learners.length ? await learnerOnDate(tx, learners.map((l) => ({ cohort: input.cohortId, email: l.email }))) : null
        if (taken) {
          const who = learners.find((l) => l.email === taken.email.toLowerCase())
          throw fieldError('cohortId', `${who ? `${who.first_name} ${who.last_name}` : taken.email} is already booked on this date (booking ${taken.ref}${taken.held ? ', still being paid for' : ''}). Choose another date.`)
        }
        // the date as the booking saw it (its days, times and venue), as the checkout and the move save it, so a later change is noticed
        const [seen] = await tx.execute<{ sessions: unknown; venue_id: string | null }>(sql`select sessions, venue_id from public.cohorts where id = ${input.cohortId}::uuid`)
        await tx.execute(sql`update ${orders} set cohort_id = ${input.cohortId}::uuid, starts_on = ${k.starts_on}::date,
          date_seen = ${JSON.stringify({ sessions: seen.sessions, venueId: seen.venue_id })}::jsonb where id = ${o.id}::uuid`)
        // the bell (M4-45), saved with the change: the customer when their email is an account's, and the provider's order roles
        const on = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${k.starts_on}T00:00:00Z`))
        if (o.buyer_user_id) await addNotice(tx, o.buyer_user_id, { kind: 'learner.booking', title: `Date set: ${o.course_title} on ${on}`, link: `/account/bookings/${o.ref}` })
        const [g] = await tx.execute<{ name: string }>(sql`select name from ${organisations} where id = ${o.provider_id}::uuid`)
        await addNotice(tx, await providerRecipients(tx, o.provider_id, 'provider.orders.view'), { kind: 'provider.booking', title: `${g?.name ?? 'Your provider account'}: booking ${o.ref} for ${o.course_title} is now on ${on}, set by our team`, link: `/provider/orders/${o.ref}` })
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: o.provider_id, action: 'admin.order_date_set', targetType: 'order', targetId: o.ref, metadata: { startsOn: k.starts_on }, ip: ctx.ip })
        return { ok: true, startsOn: k.starts_on }
      })
      // the learners now get their joining instructions with the date, venue and times (decided 15 Dec 2026), each once, after the answer
      afterAnswer(() => sendStaffJoining(ctx.db, input.orderId))
      return set
    }),

  // A staff booking ("Booked by" staff sales): invoice or payment link, or free with the "free bookings" switch. The order
  // takes today's payment fee and the provider's commission rate, and its purchase goes into the ledger. It is for one of the
  // course's dates (`cohortId`, which it then belongs to: its places count against that date) or, without one, a self-paced place
  // or a date to be arranged. Its learners are entered as at the checkout (decided 15 Dec 2026, docs/staff-booking-learners-plan.md):
  // one per place, each email once on the date (this booking and every other), the first aid answer on an SIA course's classroom
  // date, first aid bought for those who need it at the provider's price (never on a free booking: the provider didn't agree to give
  // it); the seller saved as it stands. After the commit the same as an online booking: the buyer's account (made for a new email)
  // and the three booking emails (afterStaffBooking).
  book: adminProcedure('admin.orders.book')
    .input(
      z.object({
        buyerName: text(2, 120, 'the buyer’s name'),
        buyerEmail: z.string().trim().toLowerCase().email('Enter a valid email address.'),
        buyerCompany: z.string().trim().max(120).optional(),
        providerId: z.string().uuid('Choose a training provider.'),
        courseId: z.number().int().positive('Choose a course.'),
        cohortId: z.string().uuid().nullable(),
        quantity: z.number().int('Enter a whole number.').min(1, 'Enter 1 or more.').max(500, 'Enter 500 or fewer.'),
        unitPence: z.number().int().min(0).max(5_000_00, 'Enter £5,000 or less a place.'),
        // a staff booking is saved as paid, so it is made only once the money is in (decided 12 Dec 2026, plan F): an invoice the
        // customer has paid (`received`), or a free place. "Payment link" waits for the payment-link work
        // (docs/payment-links-plan.md); until then nothing can be booked as paid before it is paid
        method: z.enum(['invoice', 'free']),
        received: z.boolean().optional(),
        note: z.string().trim().max(500).optional(),
        // one per opening of the form (architecture review G5): Book pressed twice, or again after a timeout, is one booking
        key: z.string().trim().min(16).max(80),
        // the package, on a date or self-paced course sold in packages (its name, as the checkout sends it)
        package: z.string().trim().max(120).optional(),
        // optional for staff (decided 15 Dec 2026), saved where the online checkout keeps them, so the receipt and order pages show them
        buyerPhone: z.string().trim().max(30).refine((v) => !v || v.replace(/\D/g, '').length >= 10, 'Enter a phone number, like 07700 900 982, or leave it empty.').optional(),
        billingLine1: z.string().trim().max(160).optional(),
        billingCity: z.string().trim().max(80).optional(),
        billingPostcode: z.string().trim().max(10).refine((v) => !v || /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i.test(v), 'Enter a real postcode, like SW1A 1AA, or leave it empty.').optional(),
        // one per place (phone optional: our team may not have it); `firstAid` on an SIA course's classroom date only
        learners: z
          .array(
            z.object({
              firstName: text(1, 80, 'the learner’s first name'),
              lastName: text(1, 80, 'the learner’s last name'),
              email: z.string().trim().toLowerCase().max(254).email('Enter the learner’s email address, like name@example.com.'),
              phone: z.string().trim().max(30).refine((v) => !v || v.replace(/\D/g, '').length >= 10, 'Enter a phone number, like 07700 900 982, or leave it empty.').optional(),
              firstAid: z.enum(['have', 'need']).optional(),
            }),
          )
          .max(500),
      }),
    )
    .mutation(async ({ ctx, input, path }) => {
      if (input.method === 'free' && !can(ctx.actor, 'admin.orders.bookFree')) await refuse(ctx, 'admin.orders.bookFree', null, path)
      // the same opening of the form again (Book pressed twice, a retry after a timeout): the booking it already made
      const [made] = await ctx.db.execute<{ id: string; ref: string }>(sql`select id, ref from ${orders} where idempotency_key = ${input.key}`)
      if (made) return { id: made.id, ref: made.ref, already: true }
      if (input.method === 'free' && input.unitPence !== 0) throw fieldError('unitPence', 'A free booking has a price of £0.')
      if (input.method !== 'free' && input.unitPence === 0) throw fieldError('unitPence', 'Enter the price a place, or choose a free booking.')
      if (input.method === 'invoice' && input.received !== true) throw fieldError('received', 'Book it once the customer has paid, and tick that they have.')
      const [prov] = await ctx.db.execute<{ id: string; name: string; status: string; commission_bps: number | null; vat_registered: boolean }>(sql`select id, name, status, commission_bps, vat_registered from ${organisations} where id = ${input.providerId}::uuid and type = 'provider'`)
      if (!prov) throw fieldError('providerId', 'Choose a training provider.')
      if (prov.status !== 'active') throw fieldError('providerId', 'This provider is not active, so it can’t take bookings.')
      // the course: one of this provider's live courses (its title is kept on the order as it is today)
      const [course] = await ctx.db.execute<{ title: string; first_aid_pence: number | null; sia: boolean; classroom: boolean }>(sql`select c.title, c.first_aid_pence, coalesce(${siaCourse('c')}, false) sia, 'classroom' = any(coalesce(c.methods, '{}')) classroom from public.courses c where c.id = ${input.courseId} and c.organisation_id = ${prov.id} and c.kind = 'provider' and c.status = 'live'`)
      // the seller as it stands, kept on the order for the receipt (plan R1), as the checkout keeps it
      const [seller] = await ctx.db.execute<{ vat_number: string | null; city: string | null; cancellation_policy: string | null; booking_terms: string | null }>(sql`select vat_number, city, cancellation_policy, booking_terms from ${organisations} where id = ${prov.id}::uuid`)
      if (!course) throw fieldError('courseId', 'Choose one of this provider’s live courses.')
      const f = await fees(ctx.db)
      const commissionBps = prov.commission_bps ?? (await defaultCommission(ctx.db)).bps
      const feeBps = feeFor(input.method, f)
      if (input.learners.length !== input.quantity) throw fieldError('learners', `Enter one learner for each place: ${input.quantity} ${input.quantity === 1 ? 'place needs 1 learner' : `places need ${input.quantity} learners`}.`)
      const twice = input.learners.find((x, i) => input.learners.findIndex((y) => y.email === x.email) !== i)
      if (twice) throw fieldError('learners', `${twice.email} is entered twice. Each place needs a different person.`)
      // orders taken by hand, per person (outside review #4), as the provider's New order and our payment link: counted only once the
      // form's own checks pass and it isn't the same booking again (pre-push review #5)
      if (!(await allowed('orderCreate', ctx.user.id))) throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: LIMITS.orderCreate.message })
      const [buyer] = await ctx.db.execute<{ id: string }>(sql`select id from auth.users where lower(email) = ${input.buyerEmail} and deleted_at is null limit 1`)
      const ref = await newRef(ctx.db, 'RT')
      // the package and what it includes, by the checkout's own rule (quote.mts priceOf): whether first aid is asked follows it
      const packageOf = async (tx: Tx, tiers: Tier[] | null, own: { pricePence: number | null; wasPricePence: number | null }) => {
        if (!tiers?.length && !input.package) return { packageName: null, includes: null, firstAidIncluded: false }
        const p = priceOf(tiers, { ...own, sia: course.sia }, input.package, await includedCourses(tx, includedIds([tiers])))
        if ('problem' in p) throw fieldError('package', p.problem === PACKAGE_WORDS.flat ? 'This is sold at one price, not in packages.' : p.problem)
        return p
      }
      let id: string
      try {
        id = await ctx.db.transaction(async (tx) => {
          // the course's row is held until the booking is saved: a provider deleting the course at the same moment (it locks the same
          // row, modules/provider/courses.mts deleteCourse) either goes first, and this booking is refused, or sees the booking
          const [held] = await tx.execute(sql`select 1 from public.courses where id = ${input.courseId} and organisation_id = ${prov.id}::uuid and kind = 'provider' and status = 'live' for share`)
          if (!held) throw fieldError('courseId', 'Choose one of this provider’s live courses.')
          // the date: locked after the course (the order the provider's own changes to it take), so its places, its bookings switch and
          // whether it is cancelled are read as they are, and a second booking or a change to its places at the same moment waits
          let startsOn: string | null = null
          let selfPaced = false
          let firstAidPence: number | null = null
          let asksFirstAid = false
          let priced: { packageName: string | null; includes: QuoteLine['includes']; firstAidIncluded: boolean } = { packageName: null, includes: null, firstAidIncluded: false }
          if (input.cohortId) {
            // the same rules as learners' checkout (lib/bookings.mts dateProblem), with a date under way allowed for staff; the course
            // and provider were checked above (its course's row is held), and its learning option is read under that lock
            const [k] = await tx.execute<DateState & { price_pence: number; was_price_pence: number | null; tiers: Tier[] | null }>(sql`
              select ${DATE_STATE}, k.price_pence, k.was_price_pence, p.tiers from ${DATE_FROM} left join public.price_plans p on p.id = k.plan_id
              where k.id = ${input.cohortId}::uuid for update of k`)
            if (!k || k.course_id !== input.courseId) throw fieldError('cohortId', 'Choose one of this course’s dates.')
            const problem = dateProblem(k, ukToday(), { startedOk: true })
            if (problem) throw fieldError('cohortId', STAFF_DATE_PROBLEM[problem](k.method_name ?? k.method))
            const left = k.capacity - (await placesBooked(tx, input.cohortId))
            if (input.quantity > left) throw fieldError('quantity', left > 0 ? `Only ${left} ${left === 1 ? 'place is' : 'places are'} left on this date.` : 'This date is full. Choose another.')
            startsOn = k.starts_on
            priced = await packageOf(tx, k.tiers, { pricePence: k.price_pence, wasPricePence: k.was_price_pence })
            // the SIA first aid question, as the checkout asks it (each learner answers; not when the package includes first aid); first
            // aid bought at the provider's price for those who need it, never on a free booking (decided 15 Dec 2026: a free place is our
            // team's decision, not the provider's)
            asksFirstAid = k.method === 'classroom' && course.sia && !priced.firstAidIncluded
            firstAidPence = asksFirstAid && input.method !== 'free' ? course.first_aid_pence : null
            // one person once per date, across every booking on it (paid, or a place still being paid for), under the date's lock
            const taken = await learnerOnDate(tx, input.learners.map((x) => ({ cohort: input.cohortId!, email: x.email })))
            if (taken) {
              const who = input.learners.find((x) => x.email === taken.email)
              throw fieldError('learners', `${who ? `${who.firstName} ${who.lastName}` : taken.email} is already booked on this date (booking ${taken.ref}${taken.held ? ', still being paid for' : ''}). Each person can be booked once on a date.`)
            }
          } else {
            // no date: a place on its self-paced option, refused when that option isn't taking bookings (a course without one keeps
            // "date to be arranged")
            const [sp] = await tx.execute<{ name: string; closed: boolean; offered: boolean; price_pence: number | null; tiers: Tier[] | null }>(sql`
              select (select name from public.delivery_methods where slug = 'self-paced') name, 'self-paced' = any(c.closed_methods) closed,
                'self-paced' = any(coalesce(c.methods, '{}')) offered, c.price_pence, p.tiers
              from public.courses c left join public.price_plans p on p.id = c.plan_id where c.id = ${input.courseId}`)
            if (sp?.closed) throw fieldError('cohortId', `${sp.name} isn’t taking bookings on this course: its provider has stopped new bookings for it. Choose a date instead.`)
            selfPaced = Boolean(sp?.offered) // otherwise "date to be arranged", paid out once it is given a date that has passed
            // a self-paced place on a plan takes its package; a date to be arranged has none (its date isn't known yet)
            priced = await packageOf(tx, selfPaced ? sp!.tiers : null, { pricePence: sp?.price_pence ?? null, wasPricePence: null })
            // a date to be arranged on an SIA course taught in a classroom: each learner's first aid answer is asked now, as on its
            // classroom dates (decided 15 Dec 2026), so nobody reaches the date without one; first aid bought as there
            if (!selfPaced && course.sia && course.classroom) {
              asksFirstAid = true
              firstAidPence = input.method !== 'free' ? course.first_aid_pence : null
            }
          }
          const missing = asksFirstAid && input.learners.find((x) => !x.firstAid)
          if (missing) throw fieldError('learners', `Answer the first aid question for ${missing.firstName} ${missing.lastName}: do they have a valid Emergency First Aid at Work certificate, or need one?`)
          // first aid for each learner who needs it, at the course's first aid price, each with its own reference
          const needing = firstAidPence ? input.learners.filter((x) => x.firstAid === 'need') : []
          const extras = needing.length * (firstAidPence ?? 0)
          const gross = input.unitPence * input.quantity + extras
          const [row] = await tx
            .insert(orders)
            .values({ ref, channel: 'staff', buyerUserId: buyer?.id ?? null, buyerName: input.buyerName, buyerEmail: input.buyerEmail, buyerCompany: input.buyerCompany || null, providerId: prov.id, courseId: input.courseId, courseTitle: course.title, cohortId: input.cohortId, startsOn, selfPaced, quantity: input.quantity, unitPence: input.unitPence, extrasPence: extras, grossPence: gross, method: input.method, status: 'paid', feeBps, commissionBps, vatPence: prov.vat_registered ? vatIn(gross) : 0, bookedBy: ctx.user.id, note: input.note || null,
              sellerName: prov.name, sellerVatNumber: prov.vat_registered ? seller?.vat_number ?? null : null, sellerCity: seller?.city ?? null, providerTermsId: await termsVersion(tx, prov.id, seller?.cancellation_policy ?? null, seller?.booking_terms ?? null),
              packageName: priced.packageName, packageIncludes: priced.includes, idempotencyKey: input.key,
              buyerPhone: input.buyerPhone || null, billingLine1: input.billingLine1 || null, billingCity: input.billingCity || null, billingPostcode: input.billingPostcode ? formatPostcode(input.billingPostcode) : null })
            .returning({ id: orders.id })
          // the first aid answer is kept only where it was asked (null otherwise: never a guess)
          const kept = await tx.insert(orderDelegates).values(input.learners.map((x) => ({ orderId: row.id, firstName: x.firstName, lastName: x.lastName, email: x.email, phone: x.phone || null, firstAid: asksFirstAid ? x.firstAid ?? null : null }))).returning({ id: orderDelegates.id, email: orderDelegates.email })
          if (needing.length) await tx.insert(orderExtras).values(needing.map((x, n) => ({ orderId: row.id, ref: `${ref}-FA${n + 1}`, kind: 'first_aid', name: FIRST_AID_NAME, pricePence: firstAidPence!, delegateId: kept.find((d) => d.email === x.email)?.id ?? null, place: n + 1 })))
          await tx.insert(ledgerEntries).values({ type: 'purchase', providerId: prov.id, orderId: row.id, ...splitOf(gross, feeBps, commissionBps), note: `Staff booking (${input.method.replace('_', ' ')})`, createdBy: ctx.user.id })
          // the bell (M4-45): the customer, when the email is an account's (the booking shows in it), and the provider's roles that
          // see orders; saved with the booking, so neither is told of a booking that wasn't made
          const when = startsOn ? ` on ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${startsOn}T00:00:00Z`))}` : ''
          if (buyer) await addNotice(tx, buyer.id, { kind: 'learner.booking', title: `Booking confirmed: ${course.title}${when}`, link: `/account/bookings/${ref}` })
          await addNotice(tx, await providerRecipients(tx, prov.id, 'provider.orders.view'), {
            kind: 'provider.booking',
            title: `${prov.name}: new booking ${ref} for ${course.title}${when}, ${input.quantity} ${input.quantity === 1 ? 'place' : 'places'}, made by our team`,
            link: `/provider/orders/${ref}`,
          })
          await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: prov.id, action: 'admin.order_booked', targetType: 'order', targetId: ref, metadata: { pounds: (gross / 100).toFixed(2), method: input.method, ...(input.method === 'invoice' ? { received: true } : {}) }, ip: ctx.ip })
          return row.id
        })
      } catch (e) {
        // the same key saved at the same moment by a second press: its booking, made once
        const [again] = await ctx.db.execute<{ id: string; ref: string }>(sql`select id, ref from ${orders} where idempotency_key = ${input.key}`)
        if (again) return { id: again.id, ref: again.ref, already: true }
        throw e
      }
      // after the answer (a large group's 20-odd emails must not hold it up), never undoing the booking: the buyer's account and the
      // booking emails, each once; the daily job catches up anything not sent
      const bookingId = id
      afterAnswer(() => afterStaffBooking(ctx.db, bookingId))
      return { id, ref, already: false }
    }),

  // Cancel the whole booking: whatever has not been given back is reversed ("cancel" in the ledger). Like a refund, it needs the
  // "refunds" switch and your limit covers the amount: the money the buyer paid and hasn't had back (never the full price, which a
  // discount Read Training paid for makes larger). An order the buyer paid nothing for (a 100% discount) gives back £0 and still
  // takes back the provider's share.
  cancel: adminProcedure('admin.panel.open')
    .input(z.object({ orderId: z.string().uuid(), reason: text(3, 500, 'why the booking is cancelled') }))
    .mutation(async ({ ctx, input, path }) => {
      const out = await ctx.db.transaction(async (tx) => {
        const o = await lockOrder(tx, input.orderId)
        await refuseWhileChoosing(tx, o.id)
        if (!tookMoney(o)) throw new TRPCError({ code: 'BAD_REQUEST', message: o.status === 'pending' || o.status === 'failed' ? 'This booking was never paid, so there is nothing to cancel.' : 'This booking has nothing left to cancel.' })
        // S2: not while a refund made in Stripe's dashboard on this payment is unrecorded (the same money could go back twice)
        const unrecorded = await unrecordedFor(tx, o.id)
        if (unrecorded) throw new TRPCError({ code: 'BAD_REQUEST', message: unrecordedWords(unrecorded) })
        const m = await moneyOf(tx, o)
        if (m.openRefunds || m.openDisputes) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Decide the open refund request or dispute first.' })
        const amount = m.paid - m.given
        if (!can(ctx.actor, 'admin.refunds.decide', { amountPence: amount })) await refuse(ctx, 'admin.refunds.decide', o.provider_id, path)
        // how the money reaches the buyer, read before it is given back (the admin pays the part outside: howBack)
        const back = await howBack(tx, o.id, amount)
        // the booking is over: out of any payout not sent yet, as a refund request and a dispute take it (architecture review M2)
        await takeOutOfPayouts(tx, o, { userId: ctx.user.id, ip: ctx.ip }, 'cancel')
        // what goes back has a refund of its own (kind cancel, M5-15, A2): its way back saved once, so its Stripe refund has a record,
        // a key and a state, and the ledger's cancel line points at it; nothing goes back, nothing to record
        let refundId: string | null = null
        if (amount > 0) {
          const done = back.via === 'none'
          const [row] = await tx.insert(refunds).values({
            orderId: o.id, kind: 'cancel', askedBy: 'staff', askedPence: amount, amountPence: amount, reason: input.reason, requestedBy: ctx.user.id,
            status: done ? 'refunded' : 'approved', decidedBy: ctx.user.id, decidedAt: new Date(), backVia: back.via, backOutsidePence: back.outsidePence, refundedAt: done ? new Date() : null,
          }).returning({ id: refunds.id })
          refundId = row.id
        }
        if (amount > 0) await giveBack(tx, o, 'cancel', amount, refundId ? { refundId } : {}, input.reason, ctx.user.id)
        else await cancelFreeOrder(tx, o, input.reason, ctx.user.id)
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: o.provider_id, action: 'admin.order_cancelled', targetType: 'order', targetId: o.ref, metadata: { pounds: (amount / 100).toFixed(2), reason: input.reason }, ip: ctx.ip })
        // the buyer's bell (OR-2): their booking is cancelled (the email says how the money comes back)
        const [buyer] = await tx.execute<{ id: string | null }>(sql`select buyer_user_id id from ${orders} where id = ${o.id}::uuid`)
        if (buyer?.id) await addNotice(tx, buyer.id, { kind: 'learner.booking', title: `Your booking ${o.ref} for ${o.course_title} was cancelled`, link: `/account/bookings/${o.ref}` })
        // the provider's money roles are told, with no reason (Q1, the user 19 Dec; H1)
        const [g] = await tx.execute<{ name: string }>(sql`select name from ${organisations} where id = ${o.provider_id}::uuid`)
        await addNotice(tx, await providerRecipients(tx, o.provider_id, 'provider.finance.view'), {
          kind: 'provider.refund',
          title: amount > 0 ? `${g.name}: ReadTraining cancelled ${o.ref} and is refunding £${pounds(amount)}` : `${g.name}: ReadTraining cancelled ${o.ref}`,
          link: `/provider/orders/${encodeURIComponent(o.ref)}`,
        })
        return { back, refundId }
      })
      // the card's part to Stripe, after the commit
      const sent = out.refundId && out.back.via === 'stripe' && out.back.outsidePence > 0 ? await sendRefund(ctx.db, out.refundId, { wait: true }) : null
      if (out.refundId) await afterRefundChange(ctx.db, out.refundId)
      await afterCancel(ctx.db, input.orderId)
      return { ok: true, back: out.back, sent }
    }),
})

// ---- disputes Stripe tells us of (architecture review M3, decided 15 Dec 2026) ------------------------------------------------------
// A card or Klarna payment disputed with the buyer's bank: Stripe has already taken the money, so the bookings must not be paid out
// to their providers meanwhile. One Stripe dispute covers a whole payment (BK-…), which can hold several courses: each paid order of it
// gets a dispute record with Stripe's id, Stripe's amount shared by what the card paid for each (never more than is left on it), and
// comes out of any payout not sent yet, as a dispute our team opens does. Closed by Stripe: won (or an inquiry closed) changes nothing,
// lost gives the amount back in the ledger, as our team's Lost does. Each once: a second delivery finds the records already there.
// Called by the webhook inside its transaction (stripe/webhook.mts), logged as the system (Important).
export type StripeDispute = { id: string; amount: number; reason: string; status: string; payment_intent: string | { id: string } | null; created: number; evidence_details?: { due_by: number | null } | null; balance_transactions?: { fee: number }[] | null }

const londonDay = (seconds: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(seconds * 1000))

// A dispute still waiting for its payment to be recorded this long after Stripe opened it is logged instead of retried (Stripe stops
// trying after 3 days on the live site)
const UNSETTLED_GIVE_UP_SECONDS = 2 * 86_400
const pounds = (pence: number) => (pence / 100).toFixed(2)
const intentOf = (d: StripeDispute) => (typeof d.payment_intent === 'string' ? d.payment_intent : d.payment_intent?.id ?? null)

// What Stripe took that no order shows (STR-1, decided 15 Dec 2026): never dropped quietly, logged as Important with what to do
const UNRECORDED_NOTE = {
  not_paid: 'Its payment was never recorded as paid. Check the payment in Stripe and answer the dispute there.',
  refunded: 'The booking was already refunded or cancelled. Answer the dispute in Stripe with the refund.',
  more_than_left: 'More than our bookings show as left to give back (after refunds, a cancellation or a dispute our team opened). Check it in Stripe and answer the dispute there.',
} as const
const logUnrecorded = (tx: Tx, d: StripeDispute, payment: { ref: string } | null, pence: number, why: keyof typeof UNRECORDED_NOTE) =>
  logActivity(tx, { actorUserId: null, actorIdentity: 'system', action: 'stripe.dispute_unrecorded', targetType: 'payment', targetId: payment?.ref ?? d.id, metadata: { pounds: pounds(pence), stripe: d.id, why, note: UNRECORDED_NOTE[why] }, ip: null })

// `quiet`: called by the close for an opening that never reached us; the close's own lines say what happened (QA 15 Dec: no "answer it
// in Stripe" for a dispute already closed, and no second line for one opened then closed)
export async function stripeDisputeOpened(tx: Tx, d: StripeDispute, { quiet = false } = {}): Promise<void> {
  const intent = intentOf(d)
  // the payment first, locked (STR-1): Stripe can send the dispute a moment after the payment, while payment_intent.succeeded is still
  // marking it paid under this same lock (markPaid), so this waits for that to finish and then reads the orders as paid
  const [p] = intent ? await tx.execute<{ id: string; ref: string; status: string }>(sql`select id, ref, status::text status from public.payments where stripe_payment_intent_id = ${intent} for update`) : []
  if (!p) {
    await logActivity(tx, { actorUserId: null, actorIdentity: 'system', action: 'stripe.dispute_unmatched', targetType: 'payment', targetId: d.id, metadata: { pounds: pounds(d.amount), reason: d.reason }, ip: null })
    return
  }
  const [had] = await tx.execute(sql`select 1 from ${disputes} where stripe_dispute_id = ${d.id} limit 1`)
  if (had) return
  // A dispute means Stripe charged the card, so this payment ends paid (or refunded) once its payment_intent.succeeded is handled. Until
  // then it is refused: the webhook answers 500, keeps nothing, and Stripe sends it again. One still unsettled after two days is logged.
  if (p.status !== 'paid' && p.status !== 'refunded') {
    if (Date.now() / 1000 - d.created < UNSETTLED_GIVE_UP_SECONDS) throw new Error(`dispute ${d.id} on ${p.ref} came before its payment was recorded (${p.status}); Stripe sends it again`)
    if (!quiet) await logUnrecorded(tx, d, p, d.amount, 'not_paid')
    return
  }
  // every order the payment bought (a failed one bought nothing: a late payment refunded in full), Stripe's amount shared by what the card
  // paid for each, so a course already refunded or cancelled keeps its share (logged below) rather than passing it to the others
  const ids = await tx.execute<{ id: string; card: number }>(sql`
    select id, (gross_pence - discount_pence - wallet_pence)::int card from ${orders}
    where payment_id = ${p.id}::uuid and status not in ('pending', 'failed') order by created_at, id`)
  const shares = shareOut(d.amount, ids.map((o) => Math.max(o.card, 0)))
  const due = londonDay(d.evidence_details?.due_by ?? d.created + 7 * 86_400)
  // what no order shows, by why: a booking refunded or cancelled (or the whole payment refunded), or more than is left on one
  let recorded = 0
  let refunded = p.status === 'refunded' ? d.amount : 0
  let alreadyLost = 0
  for (const [n, { id }] of ids.entries()) {
    const o = await lockOrder(tx, id)
    const m = await moneyOf(tx, o)
    // a dispute our team recorded by hand and already marked LOST before Stripe's message (review of Phase 4, #4, the architect's simple
    // version, 21 Dec): its loss is already in the ledger, so no new record and nothing attached; one Important line for our team to
    // check Stripe's amount, counted neither as refunded nor as recorded (so no misleading "more than left" or "differs" line), and its
    // share is left out of the close's comparison (stripeDisputeClosed reads this line)
    const [lostHand] = await tx.execute<{ id: string; provider_share: number }>(sql`
      select d.id, (select -coalesce(sum(l.provider_pence), 0) from ${ledgerEntries} l where l.dispute_id = d.id and l.type = 'dispute')::int provider_share
      from ${disputes} d where d.order_id = ${o.id}::uuid and d.status = 'lost' and d.stripe_dispute_id is null order by d.closed_at desc nulls last limit 1`)
    if (lostHand) {
      alreadyLost += shares[n]
      const [said] = await tx.execute(sql`select 1 from public.activity_log where action = 'stripe.dispute_already_lost' and metadata->>'stripe' = ${d.id} and target_id = ${o.ref} limit 1`)
      if (!said) await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: o.provider_id, action: 'stripe.dispute_already_lost', targetType: 'order', targetId: o.ref, metadata: { stripe: d.id, dispute: lostHand.id, share: shares[n], pounds: pounds(lostHand.provider_share), stripeAmount: pounds(d.amount), note: `Stripe reports dispute ${d.id} on ${o.ref}, which our team already marked lost (£${pounds(lostHand.provider_share)} reversed from the provider). Check the amounts in Stripe and adjust if they differ.` }, ip: null })
      continue
    }
    if (!tookMoney(o)) refunded += shares[n]
    // what the buyer paid and hasn't had back, less a dispute already open on it. An open refund request doesn't lower it: Stripe has
    // taken the money and won't refund a disputed payment, so that request is to be declined (decided 15 Dec 2026)
    // a dispute our team recorded by hand on this order, still open: it IS this one (M5-19), so it takes Stripe's id and details and
    // Stripe's share, never a second record counted twice
    const [hand] = tookMoney(o) ? await tx.execute<{ id: string; amount_pence: number }>(sql`
      select id, amount_pence from ${disputes} where order_id = ${o.id}::uuid and status = 'open' and stripe_dispute_id is null order by created_at limit 1 for update`) : []
    const amount = tookMoney(o) ? Math.max(0, Math.min(shares[n], m.paid - m.given - m.openDisputes + (hand?.amount_pence ?? 0))) : 0
    if (hand) {
      await tx.execute(sql`update ${disputes} set stripe_dispute_id = ${d.id}, stripe_status = ${d.status}, stripe_reason = ${d.reason}, evidence_due = ${due}::date,
        amount_pence = ${amount > 0 ? amount : hand.amount_pence} where id = ${hand.id}::uuid`)
      await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: o.provider_id, action: 'stripe.dispute_matched', targetType: 'order', targetId: o.ref, metadata: { stripe: d.id, stripeAmount: pounds(d.amount), pounds: pounds(amount > 0 ? amount : hand.amount_pence), was: pounds(hand.amount_pence) }, ip: null })
      recorded += amount > 0 ? amount : hand.amount_pence
      continue
    }
    // recorded on every booking it covers, at £0 when nothing is left on it (J1-d, M19-b, the user 21 Dec 2026: migration 0087): a
    // booking already refunded, or one whose refund is still owed (approved and not yet sent, or failed). Then our team's money buttons
    // wait for it (J1), a lost one settles a refund still owed (P3F-1: its share less a record of £0), and Stripe's fee is shared over
    // it (shareAll); a £0 one lost gives nothing back in the ledger (stripeDisputeClosed: nothing kept)
    await tx.insert(disputes).values({ orderId: o.id, amountPence: amount, reason: `Disputed with the card issuer (Stripe: ${d.reason.replace(/_/g, ' ')})`, evidenceDue: due, stripeDisputeId: d.id, stripeStatus: d.status, stripeReason: d.reason })
    await takeOutOfPayouts(tx, o, { userId: null, ip: null }, 'dispute')
    await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: o.provider_id, action: 'stripe.dispute_opened', targetType: 'order', targetId: o.ref, metadata: { pounds: pounds(amount), reason: d.reason, payment: p.ref, stripe: d.id, stripeAmount: pounds(d.amount) }, ip: null })
    recorded += amount
    if (m.openRefunds && !quiet) await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: o.provider_id, action: 'stripe.dispute_refund_open', targetType: 'order', targetId: o.ref, metadata: { pounds: pounds(m.openRefunds), note: 'Decline the open refund request: Stripe has taken the money for the dispute.' }, ip: null })
  }
  const unrecorded = { refunded, more_than_left: d.amount - recorded - refunded - alreadyLost }
  if (!quiet) for (const why of ['refunded', 'more_than_left'] as const) if (unrecorded[why] > 0) await logUnrecorded(tx, d, p, unrecorded[why], why)
  // the fee, if Stripe has already taken it
  await applyStripeSide(tx, d)
}

/** charge.dispute.updated, charge.dispute.funds_withdrawn, charge.dispute.funds_reinstated (M5-19): Stripe's step and evidence date,
 *  and its fee. One that arrives before its opening records the dispute quietly first, as a close does. */
export async function stripeDisputeUpdated(tx: Tx, d: StripeDispute): Promise<void> {
  const [had] = await tx.execute(sql`select 1 from ${disputes} where stripe_dispute_id = ${d.id} limit 1`)
  if (!had) await stripeDisputeOpened(tx, d, { quiet: true })
  else await applyStripeSide(tx, d)
}

/** Stripe's side of a dispute on its records: the step (forward only), the evidence date (while open), and the fee, shared across its
 *  records by amount, from the dispute's full list of balance transactions (the list only grows, so a shorter one than already used is
 *  an older message and is ignored: its length is kept in the stripe.dispute_fee log line). With the fee setting on (C6), the provider's
 *  share is charged on its ledger, the difference only. */
async function applyStripeSide(tx: Tx, d: StripeDispute): Promise<void> {
  const rows = await tx.execute<{ id: string; order_id: string; ref: string; provider_id: string; amount_pence: number; status: string; stripe_status: string | null; stripe_reason: string | null; evidence_due: string; fee: number | null }>(sql`
    select d.id, d.order_id, o.ref, o.provider_id, d.amount_pence, d.status::text status, d.stripe_status, d.stripe_reason, to_char(d.evidence_due, 'YYYY-MM-DD') evidence_due, d.stripe_fee_pence fee
    from ${disputes} d join ${orders} o on o.id = d.order_id where d.stripe_dispute_id = ${d.id} order by o.created_at, o.id, d.id for update of d`)
  if (!rows.length) return
  const due = d.evidence_details?.due_by ? londonDay(d.evidence_details.due_by) : null
  for (const r of rows) {
    const ahead = stripeStepOf(d.status) > stripeStepOf(r.stripe_status)
    const newDue = r.status === 'open' && due && due !== r.evidence_due ? due : null
    if (ahead || newDue) await tx.execute(sql`update ${disputes} set stripe_status = ${ahead ? d.status : r.stripe_status}, evidence_due = ${newDue ?? r.evidence_due}::date where id = ${r.id}::uuid`)
  }
  // the fee: only from a list at least as long as the one used before (the list only grows)
  const list = d.balance_transactions ?? []
  if (!list.length) return
  const [last] = await tx.execute<{ n: number | null }>(sql`select max((metadata->>'count')::int) n from public.activity_log where action = 'stripe.dispute_fee' and target_id = ${d.id}`)
  if (list.length < (last?.n ?? 0) || (list.length === (last?.n ?? 0))) return
  const total = disputeFeeOf(d)
  const shares = shareAll(Math.max(0, total), rows.map((r) => r.amount_pence))
  for (const [n, r] of rows.entries()) if (r.fee !== shares[n]) await tx.execute(sql`update ${disputes} set stripe_fee_pence = ${shares[n]} where id = ${r.id}::uuid`)
  // who pays it (C6, F4-1): fixed ONCE per dispute, at its first fee, under the setting of that day, and kept in that first
  // stripe.dispute_fee line; every later fee message reads it from there. A change to the setting afterwards never charges a dispute
  // whose fee came while it was off, nor credits back a charge made while it was on. Off by default, so nothing is charged until the
  // client decides and it is in the provider terms.
  const [first] = await tx.execute<{ payer: string | null }>(sql`select metadata->>'payer' payer from public.activity_log where action = 'stripe.dispute_fee' and target_id = ${d.id} order by id limit 1`)
  const payer = first ? (first.payer === 'provider' ? 'provider' : 'readtraining') : disputeFeePayer((await fees(tx)).disputeFee, d.reason) === 'provider' ? 'provider' : 'readtraining'
  await logActivity(tx, { actorUserId: null, actorIdentity: 'system', action: 'stripe.dispute_fee', targetType: 'stripe_dispute', targetId: d.id, metadata: { count: list.length, pounds: pounds(Math.max(0, total)), payer }, ip: null })
  for (const [n, r] of rows.entries()) {
    const owed = payer === 'provider' ? shares[n] : 0
    const [c] = await tx.execute<{ charged: number }>(sql`select -coalesce(sum(provider_pence), 0)::int charged from ${ledgerEntries} where type = 'charge' and dispute_id = ${r.id}::uuid`)
    const diff = owed - (c?.charged ?? 0)
    if (!diff) continue
    await tx.insert(ledgerEntries).values({ type: 'charge', providerId: r.provider_id, orderId: r.order_id, disputeId: r.id, providerPence: -diff, commissionPence: diff, note: `Stripe dispute fee (${d.id})` })
    await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: r.provider_id, action: 'stripe.dispute_fee_charged', targetType: 'order', targetId: r.ref, metadata: { pounds: pounds(diff), stripe: d.id, payer }, ip: null })
  }
}

/** A dispute lost on an order (P3F-1): the bank has returned `overlap` pence (its share of what the bank returned, less what the
 *  dispute's own record gave back) that the order's waiting refunds also owe the customer. Each waiting refund (approved and never sent,
 *  or failed), oldest first, by its card part (its wallet part went back at approval): covered in full → refunded with no Stripe call
 *  (refund.settled_by_dispute, refund-done's 'dispute' words); covered in part → failed, reason dispute_partial (never sent by Stripe,
 *  which would pay all of it; Try again refused; our team pays the rest by hand and marks it Paid back another way), with a failure
 *  line naming both amounts (the admins' email, OR-8); not covered → unchanged. Returns the refunds changed (their emails after the
 *  commit). Under the order's lock, taken by the caller. */
async function settleByDispute(tx: Tx, o: { id: string; ref: string; provider_id: string }, overlap: number, dispute: { id: string; stripe: string | null }): Promise<string[]> {
  if (overlap <= 0) return []
  const waiting = await tx.execute<{ id: string; status: string; card: number }>(sql`
    select r.id, r.status::text status, coalesce(r.back_outside_pence, 0)::int card from ${refunds} r
    where r.order_id = ${o.id}::uuid and r.back_via = 'stripe' and ((r.status = 'approved' and r.stripe_refund_id is null and not ${recordedPart('r')}) or r.status = 'failed')
    order by r.decided_at nulls last, r.created_at, r.id for update of r`)
  let left = overlap
  const changed: string[] = []
  for (const r of waiting) {
    if (left <= 0 || r.card <= 0) break
    const meta = { refund: r.id, dispute: dispute.id, ...(dispute.stripe ? { stripeDispute: dispute.stripe } : {}) }
    if (r.card <= left) {
      await tx.execute(sql`update ${refunds} set status = 'refunded', refunded_at = now() where id = ${r.id}::uuid`)
      await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: o.provider_id, action: 'refund.settled_by_dispute', targetType: 'order', targetId: o.ref, metadata: { ...meta, pounds: pounds(r.card) }, ip: null })
      left -= r.card
    } else {
      await tx.execute(sql`update ${refunds} set status = 'failed', failure_reason = 'dispute_partial' where id = ${r.id}::uuid`)
      await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: o.provider_id, action: 'refund.failed', targetType: 'order', targetId: o.ref, metadata: { ...meta, pounds: pounds(r.card), reason: 'dispute_partial', covered: pounds(left), remaining: pounds(r.card - left) }, ip: null })
      left = 0
    }
    changed.push(r.id)
  }
  return changed
}

/** A hand dispute lost (the user 21 Dec): each refund waiting on the booking to go back through Stripe (approved and never sent, or
 *  failed) is held for our team to check whether the bank's claim covered it (failed, reason dispute_check): never sent by itself;
 *  Try again is refused; our team sends it after checking ("Send it") or marks it paid back another way. `except`: the rest refunded by
 *  this loss on a cancelled date (closeWaitingAfterLostDispute), worked out from the loss itself, so never held. Returns the refunds held. */
async function holdForCheck(tx: Tx, o: { id: string; ref: string; provider_id: string }, disputeId: string, except: string | null): Promise<string[]> {
  const waiting = await tx.execute<{ id: string; card: number }>(sql`
    select r.id, coalesce(r.back_outside_pence, 0)::int card from ${refunds} r
    where r.order_id = ${o.id}::uuid and r.back_via = 'stripe' and ((r.status = 'approved' and r.stripe_refund_id is null and not ${recordedPart('r')}) or r.status = 'failed')
      and r.id is distinct from ${except}::uuid
    order by r.created_at, r.id for update of r`)
  for (const r of waiting) {
    await tx.execute(sql`update ${refunds} set status = 'failed', failure_reason = 'dispute_check' where id = ${r.id}::uuid`)
    await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: o.provider_id, action: 'refund.failed', targetType: 'order', targetId: o.ref, metadata: { refund: r.id, pounds: pounds(r.card), reason: 'dispute_check', dispute: disputeId }, ip: null })
  }
  return waiting.map((r) => r.id)
}

export async function stripeDisputeClosed(tx: Tx, d: StripeDispute): Promise<void> {
  // a closed dispute whose opening never reached us: recorded first, then closed
  const [opened] = await tx.execute(sql`select 1 from ${disputes} where stripe_dispute_id = ${d.id} limit 1`)
  if (!opened) await stripeDisputeOpened(tx, d, { quiet: true })
  // its final fee (a countered fee comes back when won) and step (M5-19)
  else await applyStripeSide(tx, d)
  // read again after the quiet opening (review of Phase 4, #4: a close that arrives first)
  const [had] = await tx.execute(sql`select 1 from ${disputes} where stripe_dispute_id = ${d.id} limit 1`)
  const lost = d.status === 'lost'
  // the orders our team had already marked lost before Stripe reported it (stripe.dispute_already_lost, one per order): no record of
  // Stripe's, so left out of the comparison below. Won: our ledger reversed money the bank gave back, so one Important line per order
  // for our team to correct with an adjustment (the disputes admins emailed, afterStripeDispute), on every won close, never changed
  // automatically (append-only ledger)
  const already = await tx.execute<{ ref: string; organisation_id: string | null; dispute: string; share: number; pounds: string }>(sql`
    select target_id ref, organisation_id, metadata->>'dispute' dispute, (metadata->>'share')::int share, metadata->>'pounds' pounds
    from public.activity_log where action = 'stripe.dispute_already_lost' and metadata->>'stripe' = ${d.id} order by id`)
  const alreadyLost = already.reduce((a, r) => a + r.share, 0)
  if (d.status === 'won')
    for (const r of already) {
      const [said] = await tx.execute(sql`select 1 from public.activity_log where action = 'stripe.dispute_won_after_lost' and metadata->>'dispute' = ${r.dispute} limit 1`)
      if (!said) await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: r.organisation_id, action: 'stripe.dispute_won_after_lost', targetType: 'order', targetId: r.ref, metadata: { stripe: d.id, dispute: r.dispute, pounds: r.pounds, note: `Stripe says the bank ruled for us on ${r.ref}; we reversed £${r.pounds} from the provider when our team marked it lost. Correct it with an adjustment.` }, ip: null })
    }
  // in the orders' own order, as the opening locks them (two disputes on one payment at once can't lock them crosswise)
  const rows = await tx.execute<{ id: string; order_id: string; amount_pence: number }>(sql`
    select d.id, d.order_id, d.amount_pence from ${disputes} d join ${orders} o on o.id = d.order_id
    where d.stripe_dispute_id = ${d.id} and d.status = 'open' order by o.created_at, o.id, d.id for update of d`)
  // already closed here (Stripe sent its close again, as another event): nothing to do and nothing to log (QA STR-1b, 16 Dec 2026). With
  // no record at all (nothing was left to record), its difference line says the close was handled
  if (!rows.length) {
    if (had) return
    const [logged] = await tx.execute(sql`select 1 from public.activity_log where action = 'stripe.dispute_amount_differs' and metadata->>'stripe' = ${d.id} limit 1`)
    if (logged) return
  }
  // lost: what Stripe finally kept, never more than we recorded (a dispute lost for less gives back less: decided 16 Dec 2026), shared by
  // what each order recorded
  const kept = lost ? shareOut(Math.min(d.amount, rows.reduce((a, r) => a + r.amount_pence, 0)), rows.map((r) => r.amount_pence)) : []
  // P3F-1: each order's share of what the bank returned, worked out as at the opening (by what the card paid for each of the payment's orders)
  const bankShare = new Map<string, number>()
  if (lost && rows.length) {
    const all = await tx.execute<{ id: string; card: number }>(sql`
      select x.id, (x.gross_pence - x.discount_pence - x.wallet_pence)::int card from ${orders} x
      where x.payment_id = (select payment_id from ${orders} where id = ${rows[0].order_id}::uuid) and x.status not in ('pending', 'failed') order by x.created_at, x.id`)
    const s = shareOut(d.amount, all.map((x) => Math.max(x.card, 0)))
    all.forEach((x, i) => bankShare.set(x.id, s[i]))
  }
  let reversed = 0
  for (const [n, r] of rows.entries()) {
    const o = await lockOrder(tx, r.order_id)
    if (lost) await settleByDispute(tx, o, (bankShare.get(r.order_id) ?? 0) - r.amount_pence, { id: r.id, stripe: d.id })
    await tx.execute(sql`update ${disputes} set status = ${lost ? 'lost' : 'won'}, stripe_status = ${d.status}, closed_at = now() where id = ${r.id}::uuid`)
    // never more than is left on the order (a refund given since can't make it fail and Stripe retry for ever)
    const m = lost ? await moneyOf(tx, o) : null
    const amount = m ? Math.min(kept[n], Math.max(0, m.paid - m.given)) : 0
    if (amount > 0) await giveBack(tx, o, 'dispute', amount, { disputeId: r.id }, 'Dispute lost (Stripe)', null)
    if (lost) await closeWaitingAfterLostDispute(tx, o, r.id)
    reversed += amount
    await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: o.provider_id, action: lost ? 'stripe.dispute_lost' : 'stripe.dispute_won', targetType: 'order', targetId: o.ref, metadata: { pounds: pounds(lost ? amount : r.amount_pence), stripe: d.status }, ip: null })
  }
  // lost for an amount our orders don't show (Stripe's changed, part of it was never on an order, or more was given back since): Read
  // Training bears the difference, so our team sees it (decided 15 Dec 2026)
  if (lost && reversed !== d.amount - alreadyLost) {
    const [p] = await tx.execute<{ ref: string }>(sql`select ref from public.payments where stripe_payment_intent_id = ${intentOf(d)}`)
    await logActivity(tx, { actorUserId: null, actorIdentity: 'system', action: 'stripe.dispute_amount_differs', targetType: 'payment', targetId: p?.ref ?? d.id, metadata: { pounds: pounds(d.amount), recorded: pounds(reversed), stripe: d.id, note: `Stripe kept £${pounds(d.amount)}; our bookings show £${pounds(reversed)} given back. Check it in Stripe.` }, ip: null })
  }
}

// A plan's packages as Book for a customer offers them, each worked out by the checkout's own rule (quote.mts priceOf): its price,
// what it includes and whether that includes first aid; one that can't be booked (an SIA course's first aid not in a classroom) is
// left out. Null when the date or course has one price.
function packagesOf(tiers: Tier[] | null, own: { pricePence: number | null; wasPricePence: number | null; sia: boolean }, included: Map<number, IncludedCourse>) {
  if (!tiers?.length) return null
  return tiers.flatMap((t) => {
    const p = priceOf(tiers, own, t.name, included)
    return 'problem' in p ? [] : [{ name: t.name, pricePence: p.unitPence, includes: (p.includes ?? []).map((x) => x.name), firstAid: p.firstAidIncluded }]
  })
}

const REFUND_STATUS = ['requested', 'approved', 'declined'] as const
// ---- a refund as our team's pages show it (M5-15): Admin › Refunds and the order page read the same row and the same rule ----------
// The admin who asked for a refund on a customer's behalf (admin.refunds.askForCustomer): its requester is the customer (so they can
// withdraw it and are told of each answer), and this admin, read from the log, counts as asking too, so they never approve it.
const recorderOf = (alias: string) => `(select l.actor_user_id from public.activity_log l where l.action = 'admin.refund_asked_for_customer' and l.metadata->>'refund' = ${alias}.id::text order by l.at limit 1)`
type RefundRow = {
  id: string; order_id: string; ref: string; amount_pence: number; asked_pence: number; reason: string; status: string; kind: string; asked_by: string
  created_at: string; asked_day: string; decided_at: string | null; decision_note: string | null; provider_reply: string | null; provider_decided_at: string | null
  back_via: string | null; back_outside_pence: number | null; failure_reason: string | null; refunded_at: string | null; retried: boolean; stripe_refund_id: string | null; provider_decided_day: string | null
  decided_day: string | null
  requested_by_id: string | null; requested_by: string | null; recorded_by_id: string | null; recorded_by: string | null; decided_by: string | null
  provider_suspended: boolean; date_cancelled: boolean; replaced: boolean; buyer_name: string; course_title: string; provider: string; gross_pence: number; paid_pence: number
  order_status: string; given: number; open_refunds: number; open_disputes: number; extra_ref: string | null; wallet_lost: string | null; recorded_part: boolean
  unrecorded: boolean
}
const REFUND_FROM = sql`${refunds} r join ${orders} o on o.id = r.order_id join ${organisations} g on g.id = o.provider_id
  left join public.cohorts k on k.id = o.cohort_id left join public.order_extras x on x.id = r.extra_id`
const REFUND_BASE = sql.raw(`r.id, r.order_id, o.ref, r.amount_pence, r.asked_pence, r.reason, r.status::text status, r.kind, r.asked_by, r.created_at,
  (r.created_at at time zone 'Europe/London')::date::text asked_day, r.decided_at, r.decision_note, r.provider_reply, r.provider_decided_at,
  r.back_via, r.back_outside_pence, r.failure_reason, r.refunded_at, r.stripe_refund_id,
  (r.provider_decided_at at time zone 'Europe/London')::date::text provider_decided_day, (r.decided_at at time zone 'Europe/London')::date::text decided_day,
  exists (select 1 from public.activity_log l where l.action = 'admin.refund_retried' and l.metadata->>'refund' = r.id::text) retried,
  r.requested_by requested_by_id, (select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from public.profiles p where p.id = r.requested_by) requested_by,
  ${recorderOf('r')} recorded_by_id, (select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from public.profiles p where p.id = ${recorderOf('r')}) recorded_by,
  (select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from public.profiles p where p.id = r.decided_by) decided_by,
  g.status = 'suspended' provider_suspended, k.cancelled_at is not null date_cancelled, ${replacedByDateCancelText('r.id')} replaced, o.buyer_name, o.course_title, g.name provider,
  o.gross_pence, (o.gross_pence - o.discount_pence)::int paid_pence, o.status::text order_status, x.ref extra_ref,
  ${recordedPartText('r')} recorded_part,
  (select (s.metadata->>'pounds')::numeric from public.activity_log s where s.action = 'refund.wallet_lost' and s.metadata->>'refund' = r.id::text limit 1) wallet_lost`)
// and whether a refund made in Stripe's dashboard on its payment is unrecorded (S2: an approved one waits to be sent until it is recorded)
const REFUND_FIELDS = sql`${REFUND_BASE}, ${unrecordedOn('r.order_id')} unrecorded`
// The tab each refund sits in, as SQL for the lists' filters and counts: the same answer as refundDecision.mts tabOf(ourDecision(…))
// (the M5-15 checks compare the two for every row). `cut`: overdueAskedBy(today), the latest asked day already past its answer-by day.
const tabSql = (cut: string) => sql`(case
  when r.kind = 'refund' and r.status = 'requested' and r.asked_by <> 'learner' then 'decide'
  when r.kind = 'refund' and r.asked_by = 'learner' and r.status = 'accepted' then 'decide'
  when r.kind = 'refund' and r.asked_by = 'learner' and r.status = 'requested' then
    (case when g.status = 'suspended' or k.cancelled_at is not null or (r.created_at at time zone 'Europe/London')::date <= ${cut}::date then 'decide' else 'provider' end)
  when r.status = 'approved' and r.back_via is not null then 'refunding'
  when r.status = 'failed' then 'failed'
  else 'done' end)`
const REFUND_TABS = ['decide', 'provider', 'refunding', 'failed', 'done'] as const satisfies readonly RefundTab[]
// Overdue (M5-18): a learner's request past its provider's answer-by day, or one the provider accepted that our team hasn't decided by
// 3 working days after (ourDueBy: the same answerByOf from the day it was accepted), so one `cut` serves both (overdueAskedBy). These
// sit in To decide.
const askOverdueSql = (cut: string) => sql`(r.kind = 'refund' and r.asked_by = 'learner' and (
  (r.status = 'requested' and (r.created_at at time zone 'Europe/London')::date <= ${cut}::date)
  or (r.status = 'accepted' and (r.provider_decided_at at time zone 'Europe/London')::date <= ${cut}::date)))`
// And a refund or cancellation approved to go back by bank transfer that our team hasn't marked sent 5 working days after its approval
// (sendByOf; the user, 24 Dec): `sent` is overdueApprovedBy(today). These sit in Refunding. A Stripe refund still at Stripe never counts.
const sendOverdueSql = (sent: string) => sql`(r.status = 'approved' and r.back_via = 'bank' and (r.decided_at at time zone 'Europe/London')::date <= ${sent}::date)`
const overdueCuts = (today: string, holidays: Set<string>) => ({ asked: overdueAskedBy(today, holidays), sent: overdueApprovedBy(today, holidays) })
const overdueSql = (c: { asked: string; sent: string }) => sql`(${askOverdueSql(c.asked)} or ${sendOverdueSql(c.sent)})`
// What kind of refund it is, for the list's Type filter (the user, 29 Dec): one meaning on every tab, every row exactly one. On To
// decide it splits the jobs ourDecision names: accepted (the provider accepted: approve its amount), unanswered (no provider answer:
// we decide instead, when overdue, the provider is suspended or the date cancelled), ours and system (our team's or the rules' own).
// withdrawn (system review L1, 30 Dec): a request the customer took back; one the rules replaced when the provider cancelled its date is
// the rules' own (system), never "no answer".
const REFUND_TYPES = ['accepted', 'unanswered', 'refused', 'withdrawn', 'ours', 'system', 'cancel'] as const
const refundTypeSql = sql`(case
  when r.kind = 'cancel' then 'cancel'
  when r.asked_by = 'system' then 'system'
  when r.asked_by = 'staff' then 'ours'
  when r.status = 'withdrawn' then (case when ${sql.raw(replacedByDateCancelText('r.id'))} then 'system' else 'withdrawn' end)
  when r.status = 'rejected' then 'refused'
  when r.provider_decided_at is not null then 'accepted'
  else 'unanswered' end)`
// The list's search: the order (RT-), its payment (BK-), the customer, the course, the provider, a first aid line, the Stripe refund
const refundSearchSql = (like: string) => sql`(o.ref ilike ${like} or o.buyer_name ilike ${like} or o.buyer_email ilike ${like} or coalesce(o.buyer_company, '') ilike ${like}
  or o.course_title ilike ${like} or g.name ilike ${like} or coalesce(x.ref, '') ilike ${like} or coalesce(r.stripe_refund_id, '') ilike ${like}
  or exists (select 1 from public.payments pm where pm.id = o.payment_id and pm.ref ilike ${like}))`
// Sort by (as on Approvals): To decide opens oldest first, the other tabs newest first; Overdue first only on the two tabs with an
// overdue rule (To decide: the requests; Refunding: the bank refunds not sent in time), otherwise the tab's own order
const REFUND_ORDERS = ['oldest', 'newest', 'overdue'] as const
const OVERDUE_TABS: readonly string[] = ['decide', 'refunding']
const firstOf = (tab: string) => (tab === 'decide' ? 'oldest' : 'newest')
const orderOf = (tab: string, order?: (typeof REFUND_ORDERS)[number]) => (!order || (order === 'overdue' && !OVERDUE_TABS.includes(tab)) ? firstOf(tab) : order)
// Made in Stripe (M5-16, S3): a refund someone made in Stripe's dashboard on one of our payments, logged once by the webhook
// (stripe.refund_unrecorded) and listed until our team records it on its booking (a refunds row then holds its Stripe id), or Stripe
// says it failed (stripe.refund_unrecorded_cleared: no money moved)
// (lib/unrecordedRefund.mts: the one rule, which the payout hold reads too)
const UNRECORDED = unrecordedFrom('l')
const LIST_TABS = [...REFUND_TABS, 'stripe'] as const
// A late or stray payment's refund that Stripe failed (OR-4, Q1, the user 21 Dec): no refund row (nothing was booked), listed in
// Failed until our team pays it back another way (refundSend.mts latePaidAnotherWay); counted in the tab and the Dashboard
// The list's search on these two (no refund row): the payment's BK reference or Stripe's refund id
const lateSearch = (like: string | null) => (like ? sql`and (f.target_id ilike ${like} or coalesce(f.metadata->>'stripe', '') ilike ${like})` : sql``)
const madeSearch = (like: string | null) => (like ? sql`and (l.target_id ilike ${like} or coalesce(l.metadata->>'payment', '') ilike ${like})` : sql``)
async function lateOwed(db: Writer, like: string | null) {
  const rows = await db.execute<{ ref: string; stripe: string; pounds: string | null; reason: string | null; why: string | null; at: string }>(sql`
    select f.target_id ref, f.metadata->>'stripe' stripe, f.metadata->>'pounds' pounds, f.metadata->>'reason' reason, f.metadata->>'why' why, f.at from ${LATE_OWED} ${lateSearch(like)} order by f.id`)
  return rows.map((r) => ({ ref: r.ref, stripeRefundId: r.stripe, amount: Number(r.pounds ?? 0), reason: r.reason, stray: r.why === 'other_payment', at: new Date(r.at).toISOString() }))
}

/** The pence a refund leaves on its order besides itself: what our team can approve at most, from the shared rule. */
const leftBesides = (r: Pick<RefundRow, 'order_status' | 'paid_pence' | 'given' | 'open_refunds' | 'open_disputes' | 'status' | 'amount_pence'>) =>
  leftOf({ status: r.order_status, paid: r.paid_pence, given: r.given, openRefunds: r.open_refunds - (isOpenRefund(r.status) ? r.amount_pence : 0), openDisputes: r.open_disputes })

function dueOf(r: RefundRow, today: string, holidays: Set<string>) {
  const learner = r.kind === 'refund' && r.asked_by === 'learner'
  // a bank refund waiting to be sent: 5 working days from its approval (sendOverdueSql)
  const dueBy = r.status === 'approved' && r.back_via === 'bank' && r.decided_day ? sendByOf(r.decided_day, holidays)
    : !learner ? null : r.status === 'requested' ? answerByOf(r.asked_day, holidays) : r.status === 'accepted' && r.provider_decided_day ? answerByOf(r.provider_decided_day, holidays) : null
  const daysOver = dueBy ? workingDaysOver(dueBy, today, holidays) : 0
  return { dueBy, overdue: dueBy !== null && dueBy < today, daysOver }
}

async function refundOut(db: Writer, actor: Parameters<typeof soleRefundApprover>[1], me: string, r: RefundRow, today: string, holidays: Set<string>) {
  const d = ourDecision({ status: r.status, askedBy: r.asked_by, kind: r.kind, askedDay: r.asked_day }, today, holidays, { providerSuspended: r.provider_suspended, dateCancelled: r.date_cancelled })
  const decidable = d.may === 'ours' || d.may === 'accepted' || d.may === 'instead'
  // deciding instead of the provider: all of what was asked, at most what is left; otherwise its own amount, never changed (RQ4)
  const most = d.may === 'instead' ? Math.min(r.asked_pence, leftBesides(r)) : r.amount_pence
  const mine = r.requested_by_id === me || r.recorded_by_id === me
  return {
    id: r.id,
    amount: r.amount_pence / 100,
    amountPence: r.amount_pence,
    askedPence: r.asked_pence,
    reason: r.reason,
    status: r.status,
    // approved before refunds were automatic: settled by hand (R1); replaced by the offer when its date was cancelled (#6)
    state: r.status === 'approved' && !r.back_via ? 'recorded' : r.status === 'withdrawn' && r.replaced ? 'replaced' : r.status,
    kind: r.kind,
    askedBy: r.asked_by,
    at: new Date(r.created_at).toISOString(),
    decidedAt: r.decided_at && new Date(r.decided_at).toISOString(),
    decisionNote: r.decision_note,
    providerReply: r.provider_reply,
    providerDecidedAt: r.provider_decided_at && new Date(r.provider_decided_at).toISOString(),
    refundedAt: r.refunded_at && new Date(r.refunded_at).toISOString(),
    failureReason: r.failure_reason,
    order: { ref: r.ref, buyer: r.buyer_name, course: r.course_title, gross: r.gross_pence / 100, paid: r.paid_pence / 100 },
    provider: r.provider,
    firstAidRef: r.extra_ref,
    requestedBy: r.requested_by,
    recordedBy: r.recorded_by,
    mine,
    sole: mine && decidable && (await soleRefundApprover(db, actor, me, most)),
    decidedBy: r.decided_by,
    may: d.may,
    why: d.why,
    answerBy: d.answerBy,
    tab: tabOf({ status: r.status, backVia: r.back_via }, d),
    mostPence: d.may === 'instead' ? most : null,
    // when it is due (M5-18): the provider's answer-by day while it waits for them; ours, 3 working days after they accepted it
    ...dueOf(r, today, holidays),
    // still to decide: how its money would reach the buyer (howBack); decided: how it was saved at approval
    back: decidable ? await howBack(db, r.order_id, Math.max(1, most)) : null,
    saved: r.back_via ? { via: r.back_via, outsidePence: r.back_outside_pence ?? 0 } : null,
    // our team's buttons on the money (refundSend.mts): Try again on a failed one, or one never sent to Stripe (approved over
    // RETRY_AFTER_MINUTES ago with no Stripe refund); Paid back another way once Try again has been tried (Q3)
    // a recorded part of a Stripe dashboard refund (M1) is never sent itself: never stuck
    stuck: !r.recorded_part && r.status === 'approved' && r.back_via === 'stripe' && r.back_outside_pence !== null && r.back_outside_pence > 0 && r.decided_at !== null
      && Date.parse(r.decided_at) < Date.now() - RETRY_AFTER_MINUTES * 60000 && !r.stripe_refund_id,
    retried: r.retried,
    // J1: Try again and Paid back another way wait while a dispute is open on the order (refundSend.mts DISPUTE_FIRST)
    disputeOpen: r.open_disputes > 0,
    // S2: a refund made in Stripe's dashboard on its payment isn't recorded yet: an approved one isn't sent until it is
    unrecorded: r.unrecorded,
    // J3: the wallet's share that went with the customer's closed account (pounds), or null
    walletLost: r.wallet_lost === null ? null : Number(r.wallet_lost),
  }
}

export const refundsRouter = createTRPCRouter({
  // Admin › Refunds (M5-15): every refund by where it stands, by tab: to decide (oldest first), with the provider (its answer-by day),
  // being refunded, failed and done (newest first), each tab's count, and pages. Each row carries the same answer ourDecision gives
  // the decide below, so the page offers only what the server allows.
  // Search (q) and Type (the user, 29 Dec) narrow every tab and its counts, as the Orders list's filters do; with neither, the counts
  // are the whole list's (the Dashboard = To decide overdue + Refunding overdue). Made in Stripe and the failed late refunds have no
  // refund row, so no type: the search alone narrows them, and a type chosen leaves the late ones out.
  list: adminProcedure('admin.orders.view')
    .input(z.object({
      tab: z.enum(LIST_TABS).default('decide'),
      q: z.string().trim().max(120).optional(),
      type: z.enum(REFUND_TYPES).optional(),
      order: z.enum(REFUND_ORDERS).optional(),
      page: paging.page,
      limit: paging.limit,
    }))
    .query(async ({ ctx, input }) => {
      const today = ukToday()
      const holidays = (await bankHolidays()).days
      const cuts = overdueCuts(today, holidays)
      const tab = tabSql(cuts.asked)
      const like = input.q ? likeOf(input.q) : null
      const searched = like ? refundSearchSql(like) : sql`true`
      const filters = input.type ? sql`${searched} and ${refundTypeSql} = ${input.type}` : searched
      const order = orderOf(input.tab, input.order)
      const late = input.tab === 'refunding' ? sendOverdueSql(cuts.sent) : askOverdueSql(cuts.asked)
      const by = order === 'overdue' ? sql`${late} desc, r.created_at ${sql.raw(firstOf(input.tab) === 'oldest' ? 'asc' : 'desc')}, r.id`
        : sql`r.created_at ${sql.raw(order === 'oldest' ? 'asc' : 'desc')}, r.id`
      const [rows, [counts], [made], types] = await Promise.all([
        input.tab === 'stripe' ? Promise.resolve([] as (RefundRow & { total: number })[]) : ctx.db.execute<RefundRow & { total: number }>(sql`
          select ${REFUND_FIELDS}, ${moneySums('o')}, ${total} total from ${REFUND_FROM} where ${tab} = ${input.tab} and ${filters}
          order by ${by} ${window(input.page, input.limit)}`),
        // overdue: To decide's (requests); overdueRefunding: Refunding's (bank refunds not sent in time). Together the Dashboard's figure.
        ctx.db.execute<Record<RefundTab | 'overdue' | 'overdueRefunding', number>>(sql`
          select ${sql.join(REFUND_TABS.map((t) => sql`count(*) filter (where ${tab} = ${t})::int ${sql.raw(`"${t}"`)}`), sql`, `)},
            count(*) filter (where ${askOverdueSql(cuts.asked)})::int overdue,
            count(*) filter (where ${sendOverdueSql(cuts.sent)})::int "overdueRefunding" from ${REFUND_FROM} where ${filters}`),
        ctx.db.execute<{ n: number; late: number }>(sql`select (select count(*) from ${UNRECORDED} ${madeSearch(like)})::int n,
          (select count(*) from ${LATE_OWED} ${lateSearch(like)})::int late`),
        // the types this tab has under the search, for the page's Type choices (as Orders offers only the channels it has)
        input.tab === 'stripe' ? Promise.resolve([] as { type: string }[])
          : ctx.db.execute<{ type: string }>(sql`select distinct ${refundTypeSql} "type" from ${REFUND_FROM} where ${tab} = ${input.tab} and ${searched}`),
      ])
      const lateShown = !input.type
      return {
        counts: { ...counts, failed: counts.failed + (lateShown ? made.late : 0), stripe: made.n },
        types: REFUND_TYPES.filter((t) => types.some((x) => x.type === t)),
        order,
        // the failed late refunds, shown first in Failed (Q1)
        late: input.tab === 'failed' && lateShown ? await lateOwed(ctx.db, like) : [],
        total: input.tab === 'stripe' ? made.n : rows[0]?.total ?? 0,
        limitPence: ctx.actor.admin?.preset === 'full' ? null : ctx.actor.admin?.refundLimitPence ?? 0,
        refunds: await Promise.all(rows.map((r) => refundOut(ctx.db, ctx.actor, ctx.user.id, r, today, holidays))),
        made: input.tab === 'stripe' ? await madeInStripe(ctx.db, input.page, input.limit, like, ctx.user.id) : [],
      }
    }),

  // Record a refund made in Stripe's dashboard on its booking (S3, M5-16): the money has already moved, so no new Stripe call. Stripe
  // is asked about the refund again first (it must be on this booking's payment, have moved money, and not be recorded yet); its amount
  // must fit what is left on the booking (Q1: a refund covering more than one booking is recorded on the main one, the rest paid back
  // another way). The record is our team's own refund, approved, its way back the card's (all of it), the ledger moved as an approval
  // moves it, but the wallet untouched (Stripe refunded card money only); refunded or still being refunded by Stripe's status.
  record: adminProcedure('admin.refunds.decide')
    // `parts`: the payment's bookings it refunded and how much on each (M1, the user 21 Dec): each at most what is left on it, together
    // exactly Stripe's amount. One booking is the simple case: one part.
    // S5 (30 Dec): `match`, approved refunds of ours waiting to be sent that this Stripe refund paid; `close`, what no booking can take,
    // with why. Stripe's amount = the matched refunds' card parts + the parts + what is closed.
    .input(z.object({
      stripeRefundId: z.string().trim().regex(/^re_[A-Za-z0-9]+$/, 'That isn’t a Stripe refund.'),
      parts: z.array(z.object({ orderId: z.string().uuid(), amountPence: z.number().int().min(1).max(100_000_000) })).max(20),
      match: z.array(z.string().uuid()).max(20).default([]),
      // C7: a customer's (or our team's) open request on the payment that this Stripe refund paid, settled at an amount: approved as usual,
      // its card part counted as paid by this refund
      settle: z.array(z.object({ refundId: z.string().uuid(), amountPence: z.number().int().min(1).max(100_000_000) })).max(20).default([]),
      close: z.object({ pence: z.number().int().min(1).max(100_000_000), reason: z.string().trim().min(10, 'Say why the rest can’t go on a booking, in at least 10 characters.').max(500) }).optional(),
      // settling a request this admin raised themselves: only as the sole approver, with why (the same rule as decide)
      ownReason: z.string().trim().max(500).optional(),
    }))
    .mutation(async ({ ctx, input, path }) => {
      let refund: Awaited<ReturnType<ReturnType<typeof requireStripe>['refunds']['retrieve']>>
      try {
        refund = await requireStripe().refunds.retrieve(input.stripeRefundId)
      } catch (e) {
        const err = e as { type?: string; message?: string }
        throw new TRPCError({ code: 'BAD_REQUEST', message: err?.type === 'StripeInvalidRequestError' ? 'Stripe has no such refund.' : 'Stripe couldn’t be reached. Try again in a minute.' })
      }
      return recordStripeRefund(ctx, refund, input.parts, path, { match: input.match, settle: input.settle, close: input.close, ownReason: input.ownReason })
    }),

  // C7 (the architect's P3): what settling an open request at an amount would give back, by the same rule as its approval (howBack): the
  // card part (what counts towards the Stripe refund) and the wallet's share, for the Record pop-up to add up live. Read only.
  settleSplit: adminProcedure('admin.refunds.decide')
    .input(z.object({ refundId: z.string().uuid(), amountPence: z.number().int().min(1).max(100_000_000) }))
    .query(async ({ ctx, input }) => {
      const [r] = await ctx.db.execute<{ order_id: string; status: string }>(sql`select order_id, status::text status from ${refunds} where id = ${input.refundId}::uuid`)
      if (!r || !['requested', 'accepted'].includes(r.status)) throw new TRPCError({ code: 'NOT_FOUND', message: 'That refund request isn’t open any more.' })
      const back = await howBack(ctx.db, r.order_id, input.amountPence)
      return { cardPence: back.via === 'stripe' ? back.outsidePence : 0, walletPence: Math.round(back.wallet * 100) }
    }),

  // Ask for a refund on an order (support can): up to what is left on it.
  request: adminProcedure('admin.orders.view')
    // `extraRef`: one learner's first aid refunded on its own (decided 14 Dec 2026): the amount is its price
    .input(z.object({ orderId: z.string().uuid(), amountPence: pence, reason: text(3, 500, 'why the refund is asked for'), extraRef: z.string().max(60).optional() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.transaction(async (tx) => {
        const o = await lockOrder(tx, input.orderId)
        await refuseWhileChoosing(tx, o.id)
        if (!tookMoney(o) || o.method === 'free') throw new TRPCError({ code: 'BAD_REQUEST', message: o.status === 'pending' || o.status === 'failed' ? 'This booking was never paid, so there is nothing to refund.' : 'This booking has nothing to refund.' })
        const m = await moneyOf(tx, o)
        if (input.amountPence > m.left) throw fieldError('amountPence', m.left > 0 ? `Enter £${(m.left / 100).toFixed(2)} or less: that is what is left on this order.` : 'Nothing is left to refund on this order.')
        let extraId: string | null = null
        if (input.extraRef) {
          const [x] = await tx.execute<{ id: string; price_pence: number; refunded: boolean; asked: boolean }>(sql`
            select x.id, x.price_pence, x.refunded_at is not null refunded,
              exists (select 1 from ${refunds} r where r.extra_id = x.id and ${refundIsOpen('r')}) asked
            from public.order_extras x where x.ref = ${input.extraRef} and x.order_id = ${o.id}::uuid`)
          if (!x) throw fieldError('extraRef', 'Choose first aid on this order.')
          if (x.refunded) throw fieldError('extraRef', 'This first aid has already been refunded.')
          if (x.asked) throw fieldError('extraRef', 'A refund for this first aid is already waiting for a decision.')
          if (input.amountPence !== x.price_pence) throw fieldError('amountPence', `A refund of this first aid is its price, £${(x.price_pence / 100).toFixed(2)}.`)
          extraId = x.id
        }
        const [row] = await tx.insert(refunds).values({ orderId: o.id, kind: 'refund', askedBy: 'staff', askedPence: input.amountPence, amountPence: input.amountPence, reason: input.reason, requestedBy: ctx.user.id, extraId }).returning({ id: refunds.id })
        // the booking waits for the decision: out of any payout not sent yet (plan M12, QA AR-6)
        await takeOutOfPayouts(tx, o, { userId: ctx.user.id, ip: ctx.ip }, 'refund')
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: o.provider_id, action: 'admin.refund_requested', targetType: 'order', targetId: o.ref, metadata: { pounds: (input.amountPence / 100).toFixed(2), reason: input.reason, ...(input.extraRef ? { firstAid: input.extraRef } : {}) }, ip: ctx.ip })
        return { id: row.id }
      })
    }),

  // Approve or decline, by what ourDecision allows (refundDecision.mts, the same answer the pages show): our team's own refund at its
  // amount; a learner's request the provider accepted, at the provider's amount, never changed (RQ4); a learner's request the
  // provider hasn't answered in time, or whose provider is suspended or date cancelled (C1), instead of the provider: all or part
  // (`amountPence`, at most what is left besides it) with a written reason. Not your own request (nor one you asked for on a customer's
  // behalf); above your limit only a Full admin. Approving saves how the money goes back, once (back_via, back_outside_pence, from
  // howBack): all to the wallet (or nothing charged) is refunded at once; the card's part goes to Stripe after the commit (M5-15b), a
  // bank transfer waits for our team to mark it paid. The customer, and the provider where it is theirs to know, are told by bell.
  decide: adminProcedure('admin.refunds.decide')
    .input(z.object({ id: z.string().uuid(), decision: z.enum(['approve', 'decline']), note: z.string().trim().max(1000).optional(), ownReason: z.string().trim().max(500).optional(), amountPence: pence.optional() }))
    .mutation(async ({ ctx, input, path }) => {
      const holidays = (await bankHolidays()).days
      const refuseWith = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message })
      const out = await ctx.db.transaction(async (tx) => {
        // the request first, then the order: the same order every decision on it locks them in
        const [r] = await tx.execute<{ id: string; order_id: string; amount_pence: number; asked_pence: number; status: string; kind: string; asked_by: string; asked_day: string; requested_by: string | null; extra_id: string | null; recorded_by: string | null }>(sql`
          select id, order_id, amount_pence, asked_pence, status::text status, kind, asked_by, (created_at at time zone 'Europe/London')::date::text asked_day, requested_by, extra_id,
            ${sql.raw(recorderOf('r'))} recorded_by
          from ${refunds} r where id = ${input.id}::uuid for update`)
        if (!r) throw notFound('refund request')
        const o = await lockOrder(tx, r.order_id)
        const [f] = await tx.execute<{ provider: string; suspended: boolean; cancelled: boolean; buyer: string | null }>(sql`
          select g.name provider, g.status = 'suspended' suspended, coalesce(k.cancelled_at is not null, false) cancelled, o.buyer_user_id buyer
          from ${orders} o join ${organisations} g on g.id = o.provider_id left join public.cohorts k on k.id = o.cohort_id where o.id = ${o.id}::uuid`)
        const d = ourDecision({ status: r.status, askedBy: r.asked_by, kind: r.kind, askedDay: r.asked_day }, ukToday(), holidays, { providerSuspended: f.suspended, dateCancelled: f.cancelled })
        if (d.may === 'final') {
          throw refuseWith(r.status === 'withdrawn' ? 'The customer withdrew this request, so there is nothing to decide.'
            : r.status === 'rejected' ? `${f.provider} didn’t accept this request, and that answer is final.`
            : 'This refund has already been approved or declined.')
        }
        if (d.may === 'wait') throw refuseWith(`This request is with ${f.provider} until ${dayWords(d.answerBy!)}. Our team can decide it after that, if they haven’t answered.`)
        // S2: a refund made in Stripe's dashboard on this payment isn't recorded: approving now could give the same money back twice
        // (Decline moves no money, so it stays allowed)
        if (input.decision === 'approve') {
          const u = await unrecordedFor(tx, o.id)
          if (u) throw refuseWith(unrecordedWords(u))
        }
        const learnerAsked = r.asked_by === 'learner'
        const note = input.note?.trim() || ''
        // a learner's request: the provider and the customer read our reason (H1), so it is a real sentence
        if (input.decision === 'decline' && note.length < (learnerAsked ? 10 : 1)) throw fieldError('note', learnerAsked ? 'Tell the customer and the provider why, in at least 10 characters.' : 'Enter why the refund is declined. The admin who started it will see it.')
        if (input.decision === 'approve' && d.may === 'instead' && note.length < 10) throw fieldError('note', 'Tell the customer and the provider why, in at least 10 characters: you are deciding instead of the provider.')
        // what is left besides this request, from the shared rule
        const [sums] = await tx.execute<{ given: number; open_refunds: number; open_disputes: number }>(sql`select ${moneySums('o')} from ${orders} o where o.id = ${o.id}::uuid`)
        const left = leftOf({ status: o.status, paid: paidOf(o), given: sums.given, openRefunds: sums.open_refunds - (isOpenRefund(r.status) ? r.amount_pence : 0), openDisputes: sums.open_disputes })
        // the amount: deciding instead of the provider, all (the most) or part; otherwise the request's own, never changed (RQ4)
        let amount = r.amount_pence
        if (d.may === 'instead' && input.decision === 'approve') {
          const most = Math.min(r.asked_pence, left)
          if (most <= 0) throw refuseWith('Nothing is left to refund on this order. Decline the request.')
          amount = input.amountPence ?? most
          if (amount > most) throw fieldError('amountPence', `Enter £${pounds(most)} or less: ${most < r.asked_pence ? 'that is what is left on this order' : 'that is what the customer asked for'}.`)
        } else if (input.amountPence !== undefined && input.amountPence !== r.amount_pence) {
          throw fieldError('amountPence', d.may === 'accepted' ? `Our team approves the amount ${f.provider} accepted, £${pounds(r.amount_pence)}, or declines it.` : `This refund is for £${pounds(r.amount_pence)}.`)
        }
        // their own refund, or one they asked for on a customer's behalf: only as the sole approver (no other admin can approve this
        // amount), with a reason, as provider and course approvals (lib/soleApprover.mts; decided 10 Dec)
        const own = await refundDecisionAllowed(tx, ctx, path, r, o.provider_id, amount, input.ownReason)
        let back: HowBack | null = null
        if (input.decision === 'approve') {
          await refuseWhileChoosing(tx, o.id)
          // never paid, or already refunded, cancelled or lost to a dispute (STR-1: a request left over after a lost chargeback)
          if (!tookMoney(o)) throw refuseWith(o.status === 'pending' || o.status === 'failed' ? 'This booking was never paid, so it can’t be refunded. Decline the request.' : 'Nothing is left to refund on this order. Decline the request.')
          // a chargeback open at Stripe: Stripe has taken the money and won't refund a disputed payment (decided 15 Dec 2026)
          if (await chargebackOpen(tx, o.id)) throw refuseWith('The card holder disputed this payment with their bank, and Stripe has taken the money. Decline the request: the dispute decides it.')
          // more than is left (a lost dispute or another refund gave it back since): a refusal in words, never a failed save
          if (amount > left) throw refuseWith(`Only £${pounds(Math.max(0, left))} is left on this order, so this refund can’t be approved. Decline the request.`)
          // how the money reaches the buyer, read before it is given back, and saved once (M5-15): never worked out again
          back = await approveRefund(tx, o, { id: r.id, extraId: r.extra_id }, amount, { by: ctx.user.id, note: note || null })
        } else {
          await tx.execute(sql`update ${refunds} set status = 'declined', decided_by = ${ctx.user.id}::uuid, decided_at = now(), decision_note = ${note} where id = ${r.id}::uuid`)
        }
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: o.provider_id, action: input.decision === 'approve' ? 'admin.refund_approved' : 'admin.refund_declined', targetType: 'order', targetId: o.ref,
          metadata: { pounds: pounds(amount), ...(note ? { reason: note } : {}), ...(d.may === 'instead' ? { insteadOfProvider: d.why } : {}), ...(back ? { back: back.via } : {}) }, ip: ctx.ip })
        if (own) await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: o.provider_id, action: 'admin.own_request_decided', targetType: 'order', targetId: o.ref, metadata: { decision: input.decision === 'approve' ? 'refund approved' : 'refund declined', pounds: pounds(amount), reason: input.ownReason!.trim() }, ip: ctx.ip })
        await refundBells(tx, { o, provider: f.provider, buyer: f.buyer, askedBy: r.asked_by, requestedBy: r.requested_by, may: d.may, approved: input.decision === 'approve', amount, back })
        return { ok: true, back, refundId: r.id }
      })
      // the card's part to Stripe, after the commit (never inside it); what Stripe says is saved on the refund and shown to the admin
      const sent = out.back?.via === 'stripe' && out.back.outsidePence > 0 ? await sendRefund(ctx.db, out.refundId, { wait: true }) : null
      // then the emails its state now calls for (M5-17)
      await afterRefundChange(ctx.db, out.refundId)
      return { ok: true, back: out.back, sent }
    }),
})

/** The refunds made in Stripe's dashboard and not recorded yet, newest first, each with its payment's bookings and what is left on
 *  each (the Record form picks one). */
async function madeInStripe(db: Writer, page: number, limit: number, like: string | null, me: string) {
  const rows = await db.execute<{ stripe_id: string; pence: number; at: string; payment: string; status: string | null }>(sql`
    select l.target_id stripe_id, (l.metadata->>'pence')::int pence, l.at, l.metadata->>'payment' payment, l.metadata->>'stripeStatus' status
    from ${UNRECORDED} ${madeSearch(like)} order by l.at desc, l.id desc ${window(page, limit)}`)
  return Promise.all(rows.map(async (r) => {
    const bookings = await db.execute<{ id: string; ref: string; buyer_name: string; course_title: string; status: string; paid: number; given: number; open_refunds: number; open_disputes: number }>(sql`
      select o.id, o.ref, o.buyer_name, o.course_title, o.status::text status, (o.gross_pence - o.discount_pence)::int paid, ${moneySums('o')}
      from ${orders} o join public.payments p on p.id = o.payment_id where p.ref = ${r.payment} order by o.created_at, o.id`)
    // S5: approved refunds of ours on this payment waiting to be sent (held back while this one is unrecorded), to tick if it paid them;
    // `sending`: its send set off in the last 10 minutes (C6's safeguard), so it can't be ticked yet
    const waiting = await db.execute<{ id: string; ref: string; outside: number; sending: boolean }>(sql`
      select r.id, o.ref, r.back_outside_pence outside, coalesce(r.send_started_at > now() - interval '10 minutes', false) sending
      from ${refunds} r join ${orders} o on o.id = r.order_id join public.payments p on p.id = o.payment_id
      where p.ref = ${r.payment} and r.status = 'approved' and r.back_via = 'stripe' and r.stripe_refund_id is null and coalesce(r.back_outside_pence, 0) > 0 and not ${recordedPart('r')}
      order by r.created_at, r.id`)
    const requests = await db.execute<{ id: string; ref: string; status: string; asked: number; amount: number; extra: string | null; disputed: boolean; mine: boolean }>(sql`
      select r.id, o.ref, r.status::text status, r.asked_pence asked, r.amount_pence amount, r.extra_id extra, ${disputeOpenOn('r.order_id')} disputed,
        (r.requested_by = ${me}::uuid or ${sql.raw(recorderOf('r'))} = ${me}::uuid) mine
      from ${refunds} r join ${orders} o on o.id = r.order_id join public.payments p on p.id = o.payment_id
      where p.ref = ${r.payment} and r.kind = 'refund' and r.status::text in ('requested', 'accepted') order by r.created_at, r.id`)
    return {
      stripeId: r.stripe_id, amount: r.pence / 100, at: new Date(r.at).toISOString(), payment: r.payment, stripeStatus: r.status,
      bookings: bookings.map((b) => ({ id: b.id, ref: b.ref, buyer: b.buyer_name, course: b.course_title, left: leftOf({ status: b.status, paid: b.paid, given: b.given, openRefunds: b.open_refunds, openDisputes: b.open_disputes }) / 100 })),
      waiting: waiting.map((w) => ({ id: w.id, ref: w.ref, amount: w.outside / 100, sending: w.sending })),
      // C7: refund requests still open on the payment (the customer's, or ours waiting for a second admin), to settle with this refund:
      // `fixed` when the amount can't change (accepted by the provider, RQ4; a first aid refund, its price), `disputed` when it can't be settled
      requests: requests.map((q) => ({ id: q.id, ref: q.ref, status: q.status, asked: q.asked / 100, amount: q.amount / 100, fixed: q.status === 'accepted' || Boolean(q.extra), firstAid: Boolean(q.extra), disputed: q.disputed, mine: Boolean(q.mine) })),
    }
  }))
}

const dayWords = (ymd: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${ymd}T12:00:00Z`))

/** Records a Stripe dashboard refund, settling all of it in one step (M1; S5 with the system check's C1, C5, C6 and the architect's R1,
 *  R2, 30 Dec). Stripe's amount A must be exactly:
 *   - M, the card parts (back_outside_pence, never the whole amount: C6) of approved refunds of ours waiting to be sent that this Stripe
 *     refund paid (ticked by our team): each marked as Stripe says (refunded, or still being refunded), never sent itself; the ledger
 *     already moved at its approval;
 *   - B, the parts recorded on the payment's bookings, each at most what is left on it: one refund row and one reversal each, as before;
 *   - X, what no booking can take, closed with a reason (Read Training's loss: no ledger line), only when every booking of the payment
 *     has nothing left after the parts (R1) and no refund of ours on it is left waiting unticked (C1: closing would lift the send's hold
 *     and it would be sent as well).
 *  All of it or none, so the "not recorded" mark clears at once. The parts are numbered matched refunds first, then bookings; the first
 *  part carries Stripe's id (the row its later messages find), the others are linked by their log lines (lib/recordedParts.mts). */
export async function recordStripeRefund(ctx: { db: typeof Db; user: { id: string }; ip: string | null; actor: Parameters<typeof soleRefundApprover>[1] } & Parameters<typeof refuse>[0], refund: { id: string; amount: number; status: string | null; failure_reason?: string | null; payment_intent: string | { id: string } | null; created: number }, partsIn: { orderId: string; amountPence: number }[], path: string, more: { match?: string[]; settle?: { refundId: string; amountPence: number }[]; close?: { pence: number; reason: string }; ownReason?: string } = {}) {
  const out = outcomeOf(refund as Parameters<typeof outcomeOf>[0])
  if (out.status === 'failed') throw new TRPCError({ code: 'BAD_REQUEST', message: 'Stripe says this refund failed or was cancelled, so no money moved: there is nothing to record.' })
  const intent = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id ?? null
  const match = [...new Set(more.match ?? [])]
  const settleIn = more.settle ?? []
  if (new Set(settleIn.map((x) => x.refundId)).size !== settleIn.length || settleIn.some((x) => match.includes(x.refundId))) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Each refund can be ticked once.' })
  const closePence = more.close?.pence ?? 0
  if (new Set(partsIn.map((p) => p.orderId)).size !== partsIn.length) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Each booking can be given one amount.' })
  if (!partsIn.length && !match.length && !settleIn.length && !closePence) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Say where this refund goes: a refund of ours it paid, a booking, or the rest closed.' })
  // R2: a refund of ours being matched may already be at Stripe (a send on its way when the dashboard refund was made): asked first,
  // outside any transaction; a live refund of ours for a ticked row, or no answer, refuses it
  if (match.length) {
    if (!intent) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This Stripe refund isn’t on a card payment of ours.' })
    let live: Set<string>
    try {
      live = new Set((await requireStripe().refunds.list({ payment_intent: intent, limit: 100 })).data.filter((x) => x.status !== 'failed' && x.status !== 'canceled').map((x) => x.metadata?.refund_id).filter((x): x is string => Boolean(x)))
    } catch {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'We couldn’t check with Stripe whether a refund you ticked was sent after all. Try again in a few minutes.' })
    }
    if (match.some((id) => live.has(id))) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Stripe already has a refund of ours for a refund you ticked, so it can’t be matched: it went to the customer too. Untick it and ask our finance lead.' })
  }
  const saved = await ctx.db.transaction(async (tx) => {
    // the refunds ticked first (by id), then the bookings (theirs and the parts') in their own order: a refund before its booking, as
    // decide, the learner's withdraw and the provider's answer lock them, so none of them waits crosswise with a Record (the architect,
    // S5 review)
    const lockIds = [...match, ...settleIn.map((x) => x.refundId)]
    const lockedRefunds = lockIds.length ? await tx.execute<{ id: string; order_id: string }>(sql`select id, order_id from ${refunds} where id in (${sql.join(lockIds.map((id) => sql`${id}::uuid`), sql`, `)}) order by id for update`) : []
    if (lockedRefunds.length !== lockIds.length) throw new TRPCError({ code: 'NOT_FOUND', message: 'One of the refunds you ticked no longer exists.' })
    const ticked = lockedRefunds.filter((t) => match.includes(t.id))
    const ids = [...new Set([...partsIn.map((p) => p.orderId), ...lockedRefunds.map((t) => t.order_id)])]
    const order = ids.length ? await tx.execute<{ id: string }>(sql`select id from ${orders} where id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}) order by created_at, id`) : []
    if (order.length !== ids.length) throw new TRPCError({ code: 'NOT_FOUND', message: 'One of these bookings no longer exists.' })
    const lockedById = new Map<string, OrderRow>()
    for (const { id } of order) lockedById.set(id, await lockOrder(tx, id))
    // recorded, matched or closed already: done
    const [done] = await tx.execute(sql`select 1 from ${refunds} where stripe_refund_id = ${refund.id}
      union all select 1 from public.activity_log where action in ('admin.refund_recorded', 'admin.refund_matched', 'admin.refund_settled_by_stripe', 'admin.refund_unrecorded_closed') and metadata->>'stripe' = ${refund.id} limit 1`)
    if (done) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This Stripe refund has already been recorded.' })
    if (!can(ctx.actor, 'admin.refunds.decide', { amountPence: refund.amount })) await refuse(ctx, 'admin.refunds.decide', order.length ? lockedById.get(order[0].id)!.provider_id : null, path)
    // the payment this Stripe refund refunded: every booking named must be on it
    const [pay] = intent ? await tx.execute<{ id: string; ref: string }>(sql`select id, ref from public.payments where stripe_payment_intent_id = ${intent}`) : []
    if (!pay) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This Stripe refund isn’t on a payment of ours.' })
    for (const o of lockedById.values()) {
      const [p] = await tx.execute<{ payment_id: string | null }>(sql`select payment_id from ${orders} where id = ${o.id}::uuid`)
      if (p?.payment_id !== pay.id) throw new TRPCError({ code: 'BAD_REQUEST', message: `${o.ref} isn’t on the payment this Stripe refund refunds. Choose its payment’s bookings.` })
    }
    // M: each ticked refund, under its own lock, still approved to go back by Stripe, not sent, not being sent right now (C6's safeguard),
    // and counted by its card part (C6)
    const matched: { id: string; ref: string; provider_id: string; outside: number }[] = []
    for (const t of ticked) {
      const [r] = await tx.execute<{ id: string; status: string; back_via: string | null; outside: number | null; stripe_refund_id: string | null; sending: boolean; part: boolean }>(sql`
        select r.id, r.status::text status, r.back_via, r.back_outside_pence outside, r.stripe_refund_id, coalesce(r.send_started_at > now() - interval '10 minutes', false) sending, ${recordedPart('r')} part
        from ${refunds} r where r.id = ${t.id}::uuid for update`)
      const o = lockedById.get(t.order_id)!
      if (r.status !== 'approved' || r.back_via !== 'stripe' || r.stripe_refund_id || r.part || !(r.outside && r.outside > 0)) throw new TRPCError({ code: 'BAD_REQUEST', message: `The refund on ${o.ref} you ticked isn’t waiting to be sent by Stripe any more. Open the list again.` })
      if (r.sending) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This refund is being sent to Stripe right now. Wait a few minutes, then try again.' })
      matched.push({ id: r.id, ref: o.ref, provider_id: o.provider_id, outside: r.outside })
    }
    const m = matched.reduce((n, x) => n + x.outside, 0)
    // S (C7): each open request this Stripe refund paid, settled at its amount: what an approval would give back, its card part counted
    // in A. Checked here, under its lock; written below through the usual approval
    const settled: { id: string; o: OrderRow; amount: number; card: number; askedBy: string; requestedBy: string | null; status: string; extraId: string | null; own: boolean }[] = []
    const room = new Map<string, number>() // extra room on a booking once a request settled for less than it held back
    for (const x of settleIn) {
      const t = lockedRefunds.find((y) => y.id === x.refundId)!
      const o = lockedById.get(t.order_id)!
      const [r] = await tx.execute<{ status: string; kind: string; asked_by: string; asked_pence: number; amount_pence: number; extra_id: string | null; requested_by: string | null; recorded_by: string | null; disputed: boolean }>(sql`
        select r.status::text status, r.kind, r.asked_by, r.asked_pence, r.amount_pence, r.extra_id, r.requested_by, ${sql.raw(recorderOf('r'))} recorded_by, ${disputeOpenOn('r.order_id')} disputed
        from ${refunds} r where r.id = ${x.refundId}::uuid`)
      if (r.kind !== 'refund' || !['requested', 'accepted'].includes(r.status)) throw new TRPCError({ code: 'BAD_REQUEST', message: `The refund request on ${o.ref} has changed since you opened this. Open the list again.` })
      // P2 / C8: the bank's dispute decides a disputed booking's money (decide refuses an approval the same way)
      if (r.disputed || (await chargebackOpen(tx, o.id))) throw new TRPCError({ code: 'BAD_REQUEST', message: `A dispute is open on ${o.ref}: decide it first.` })
      // C8: a first aid refund is always its price; an accepted request is decided at the amount the provider accepted (RQ4)
      if (r.extra_id && x.amountPence !== r.amount_pence) throw new TRPCError({ code: 'BAD_REQUEST', message: `A first aid refund on ${o.ref} is settled at its price, £${pounds(r.amount_pence)}.` })
      if (r.status === 'accepted' && x.amountPence !== r.amount_pence) throw new TRPCError({ code: 'BAD_REQUEST', message: `The provider accepted £${pounds(r.amount_pence)} on ${o.ref}: settle it at that, or decide the request first.` })
      if (x.amountPence > r.asked_pence) throw new TRPCError({ code: 'BAD_REQUEST', message: `£${pounds(x.amountPence)} on ${o.ref} is more than was asked for (£${pounds(r.asked_pence)}).` })
      const [sums] = await tx.execute<{ given: number; open_refunds: number; open_disputes: number }>(sql`select ${moneySums('o')} from ${orders} o where o.id = ${o.id}::uuid`)
      const besides = leftOf({ status: o.status, paid: paidOf(o), given: sums.given, openRefunds: sums.open_refunds - r.amount_pence, openDisputes: sums.open_disputes })
      if (x.amountPence > besides) throw new TRPCError({ code: 'BAD_REQUEST', message: `Only £${pounds(Math.max(0, besides))} is left on ${o.ref} to settle.` })
      // the own-request rule, the same as decide's (the user, 30 Dec): their own request only as the sole approver, with why
      const own = await refundDecisionAllowed(tx, ctx, path, r, o.provider_id, x.amountPence, more.ownReason)
      const back = await howBack(tx, o.id, x.amountPence)
      if (back.via !== 'stripe' || back.outsidePence <= 0) throw new TRPCError({ code: 'BAD_REQUEST', message: `The refund on ${o.ref} has no card part, so this Stripe refund didn’t pay it.` })
      settled.push({ id: x.refundId, o, amount: x.amountPence, card: back.outsidePence, askedBy: r.asked_by, requestedBy: r.requested_by, status: r.status, extraId: r.extra_id, own })
      room.set(o.id, (room.get(o.id) ?? 0) + r.amount_pence - x.amountPence)
    }
    const sTotal = settled.reduce((n, x) => n + x.card, 0)
    // B: each part at most what is left on its booking (with any room a smaller settled request made)
    const leftAfter = new Map<string, number>()
    for (const pIn of partsIn) {
      const o = lockedById.get(pIn.orderId)!
      // QA C7-1: a part on a booking whose refund request is still open (and not settled here) would leave the request open, and approving
      // it later would give the same money back again: settle it, or decide it first
      const [open] = await tx.execute<{ id: string }>(sql`select r.id from ${refunds} r where r.order_id = ${o.id}::uuid and r.status::text in ('requested', 'accepted')
        ${settleIn.length ? sql`and r.id not in (${sql.join(settleIn.map((x) => sql`${x.refundId}::uuid`), sql`, `)})` : sql``} limit 1`)
      if (open) throw new TRPCError({ code: 'BAD_REQUEST', message: `${o.ref} has a refund request open. Tick it if this Stripe refund paid it, or decide the request first.` })
      const [sums] = await tx.execute<{ given: number; open_refunds: number; open_disputes: number }>(sql`select ${moneySums('o')} from ${orders} o where o.id = ${o.id}::uuid`)
      const left = leftOf({ status: o.status, paid: paidOf(o), given: sums.given, openRefunds: sums.open_refunds, openDisputes: sums.open_disputes }) + (room.get(o.id) ?? 0)
      if (pIn.amountPence > left) throw new TRPCError({ code: 'BAD_REQUEST', message: `£${pounds(pIn.amountPence)} on ${o.ref} is more than is left on it (£${pounds(Math.max(0, left))}).` })
      leftAfter.set(o.id, left - pIn.amountPence)
    }
    const b = partsIn.reduce((n, x) => n + x.amountPence, 0)
    if (m + sTotal + b + closePence !== refund.amount) throw new TRPCError({ code: 'BAD_REQUEST', message: `These add up to £${pounds(m + sTotal + b + closePence)} (refunds of ours £${pounds(m)}, requests settled £${pounds(sTotal)} on the card, bookings £${pounds(b)}, closed £${pounds(closePence)}), but Stripe refunded £${pounds(refund.amount)}. Make them add up to Stripe’s amount.` })
    // X: only what no booking can take (R1), and never while a refund of ours on the payment waits unticked (C1)
    if (closePence) {
      const [waiting] = await tx.execute<{ ref: string; outside: number }>(sql`
        select o.ref, r.back_outside_pence outside from ${refunds} r join ${orders} o on o.id = r.order_id
        where o.payment_id = ${pay.id}::uuid and r.status = 'approved' and r.back_via = 'stripe' and r.stripe_refund_id is null and coalesce(r.back_outside_pence, 0) > 0
          and not ${recordedPart('r')} ${match.length ? sql`and r.id not in (${sql.join(match.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``}
        order by r.created_at limit 1`)
      if (waiting) throw new TRPCError({ code: 'BAD_REQUEST', message: `Refund ${waiting.ref} of ours (£${pounds(waiting.outside)}) is waiting to be sent on this payment. Tick it if this Stripe refund paid it.` })
      // C7: a refund request still open on the payment (the customer's, or ours waiting for a second admin), not settled here
      const [asked] = await tx.execute<{ ref: string }>(sql`
        select o.ref from ${refunds} r join ${orders} o on o.id = r.order_id
        where o.payment_id = ${pay.id}::uuid and r.status::text in ('requested', 'accepted')
          ${settleIn.length ? sql`and r.id not in (${sql.join(settleIn.map((x) => sql`${x.refundId}::uuid`), sql`, `)})` : sql``}
        order by r.created_at limit 1`)
      if (asked) throw new TRPCError({ code: 'BAD_REQUEST', message: `${asked.ref} has a refund request open. Tick it: this Stripe refund settles it.` })
      // and a dispute open on any of its bookings: the bank's decision settles that money
      const [disputed] = await tx.execute<{ ref: string }>(sql`select o.ref from ${orders} o where o.payment_id = ${pay.id}::uuid and ${disputeOpenOn('o.id')} order by o.created_at limit 1`)
      if (disputed) throw new TRPCError({ code: 'BAD_REQUEST', message: `A dispute is open on ${disputed.ref}: decide it first.` })
      const roomRows = await tx.execute<{ id: string; ref: string; status: string; paid: number; given: number; open_refunds: number; open_disputes: number }>(sql`
        select o.id, o.ref, o.status::text status, (o.gross_pence - o.discount_pence)::int paid, ${moneySums('o')} from ${orders} o where o.payment_id = ${pay.id}::uuid order by o.created_at, o.id`)
      const fits = roomRows.find((o) => (leftAfter.get(o.id) ?? leftOf({ status: o.status, paid: o.paid, given: o.given, openRefunds: o.open_refunds, openDisputes: o.open_disputes }) + (room.get(o.id) ?? 0)) > 0)
      if (fits) throw new TRPCError({ code: 'BAD_REQUEST', message: `This refund can be recorded on ${fits.ref}: record it there before closing any of it.` })
    }
    // the refund limit covers everything this Record gives back: a settled request's whole amount, its wallet share too, as approving it
    // would check (the architect's review of C7); matched refunds were approved (and limit-checked) before
    const givenHere = settled.reduce((n, x) => n + x.amount, 0) + b + closePence
    if (givenHere > refund.amount && !can(ctx.actor, 'admin.refunds.decide', { amountPence: givenHere })) await refuse(ctx, 'admin.refunds.decide', order.length ? lockedById.get(order[0].id)!.provider_id : null, path)
    const total = matched.length + settled.length + partsIn.length
    const rows: string[] = []
    // M, written: the first part carries Stripe's id (the one save of a Stripe outcome); the rest follow it (recordedParts)
    for (const [n, x] of matched.entries()) {
      if (n === 0) await saveStripeOutcome(tx, x.id, { status: 'approved', stripeRefundId: null }, { status: out.status === 'refunded' ? 'refunded' : 'approved', stripeId: refund.id, reason: null, at: refund.created })
      else if (out.status === 'refunded') await tx.execute(sql`update ${refunds} set status = 'refunded', refunded_at = to_timestamp(${refund.created}) where id = ${x.id}::uuid`)
      await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: x.provider_id, action: 'admin.refund_matched', targetType: 'order', targetId: x.ref,
        metadata: { pounds: pounds(x.outside), stripe: refund.id, stripeStatus: refund.status, refund: x.id, part: n + 1, of: total, total: pounds(refund.amount) }, ip: ctx.ip })
      rows.push(x.id)
    }
    // S, written (C7): approved through the usual step (the ledger once, the wallet's share back), then its card part is this Stripe refund's:
    // the first part carries Stripe's id, the rest follow it (recordedParts, P1); never sent itself, never declined
    const note = `Refunded in Stripe’s dashboard (${refund.id})`
    for (const [k, x] of settled.entries()) {
      const n = matched.length + k
      const back = await approveRefund(tx, x.o, { id: x.id, extraId: x.extraId }, x.amount, { by: ctx.user.id, note })
      if (n === 0) await saveStripeOutcome(tx, x.id, { status: 'approved', stripeRefundId: null }, { status: out.status === 'refunded' ? 'refunded' : 'approved', stripeId: refund.id, reason: null, at: refund.created })
      else if (out.status === 'refunded') await tx.execute(sql`update ${refunds} set status = 'refunded', refunded_at = to_timestamp(${refund.created}) where id = ${x.id}::uuid`)
      await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: x.o.provider_id, action: 'admin.refund_approved', targetType: 'order', targetId: x.o.ref,
        metadata: { pounds: pounds(x.amount), back: back.via, stripe: refund.id, settled: true }, ip: ctx.ip })
      await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: x.o.provider_id, action: 'admin.refund_settled_by_stripe', targetType: 'order', targetId: x.o.ref,
        metadata: { pounds: pounds(x.amount), card: pounds(back.outsidePence), stripe: refund.id, stripeStatus: refund.status, refund: x.id, part: n + 1, of: total, total: pounds(refund.amount) }, ip: ctx.ip })
      // their own request decided, as decide logs it (Important, never missed)
      if (x.own) await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: x.o.provider_id, action: 'admin.own_request_decided', targetType: 'order', targetId: x.o.ref, metadata: { decision: 'refund approved (settled with a Stripe dashboard refund)', pounds: pounds(x.amount), reason: more.ownReason!.trim() }, ip: ctx.ip })
      const [f] = await tx.execute<{ provider: string; buyer: string | null }>(sql`select g.name provider, o.buyer_user_id buyer from ${orders} o join ${organisations} g on g.id = o.provider_id where o.id = ${x.o.id}::uuid`)
      await refundBells(tx, { o: x.o, provider: f.provider, buyer: f.buyer, askedBy: x.askedBy, requestedBy: x.requestedBy, may: x.status === 'accepted' ? 'accepted' : x.askedBy === 'learner' ? 'instead' : 'ours', approved: true, amount: x.amount, back })
      rows.push(x.id)
    }
    // B, written as before; numbered after the matched refunds and settled requests
    const parts = order.filter((o) => partsIn.some((p) => p.orderId === o.id)).map((o) => ({ o: lockedById.get(o.id)!, amount: partsIn.find((p) => p.orderId === o.id)!.amountPence }))
    for (const [k, { o, amount }] of parts.entries()) {
      const n = matched.length + settled.length + k
      const refunded = out.status === 'refunded'
      const [row] = await tx.insert(refunds).values({
        orderId: o.id, kind: 'refund', askedBy: 'staff', askedPence: amount, amountPence: amount, reason: `Refunded in Stripe’s dashboard (${refund.id})`, requestedBy: ctx.user.id,
        status: refunded ? 'refunded' : 'approved', decidedBy: ctx.user.id, decidedAt: new Date(), backVia: 'stripe', backOutsidePence: amount,
        // only the first part carries Stripe's id (the unique key; Stripe's later messages find this row and reach the others)
        stripeRefundId: n === 0 ? refund.id : null,
        refundedAt: refunded ? new Date(refund.created * 1000) : null,
      }).returning({ id: refunds.id })
      rows.push(row.id)
      // the booking's purchase may sit in a payout not sent yet: out of it, so the refund comes off with it (as a request takes it)
      await takeOutOfPayouts(tx, o, { userId: ctx.user.id, ip: ctx.ip }, 'refund')
      await giveBack(tx, o, 'refund', amount, { refundId: row.id }, `Refunded in Stripe’s dashboard (${refund.id})`, ctx.user.id, false, false)
      await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: o.provider_id, action: 'admin.refund_recorded', targetType: 'order', targetId: o.ref,
        metadata: { pounds: pounds(amount), stripe: refund.id, stripeStatus: refund.status, refund: row.id, ...(total > 1 ? { part: n + 1, of: total, total: pounds(refund.amount) } : {}) }, ip: ctx.ip })
      const [f] = await tx.execute<{ provider: string; buyer: string | null }>(sql`select g.name provider, o.buyer_user_id buyer from ${orders} o join ${organisations} g on g.id = o.provider_id where o.id = ${o.id}::uuid`)
      await refundBells(tx, { o, provider: f.provider, buyer: f.buyer, askedBy: 'staff', requestedBy: ctx.user.id, may: 'ours', approved: true, amount, back: { via: 'stripe', outside: amount / 100, wallet: 0, outsidePence: amount } })
    }
    // X, written: Read Training's own (no ledger line, no wallet), Important, with why and the figures
    if (closePence) {
      await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: order.length ? lockedById.get(order[0].id)!.provider_id : null, action: 'admin.refund_unrecorded_closed', targetType: 'payment', targetId: pay.ref,
        metadata: { stripe: refund.id, pounds: pounds(closePence), total: pounds(refund.amount), matched: pounds(m), settled: pounds(sTotal), recorded: pounds(b), reason: more.close!.reason }, ip: ctx.ip })
    }
    return { status: out.status === 'refunded' ? 'refunded' : 'approved', rows, refs: [...matched.map((x) => x.ref), ...settled.map((x) => x.o.ref), ...parts.map((x) => x.o.ref)] }
  })
  for (const id of saved.rows) await afterRefundChange(ctx.db, id)
  return { ok: true, status: saved.status, refs: saved.refs }
}

/** Whether this admin may decide this refund (decide, and Record settling a request, C7: the user, 30 Dec, "the same own-request rule as
 *  Approve"): their own refund, or one they asked for on a customer's behalf, only as the sole approver (no other admin can approve this
 *  amount) with a written reason (lib/soleApprover.mts; decided 10 Dec); anyone else's within their switch and limit. Refused attempts are
 *  logged (refuse). Returns whether it was their own, so the caller logs admin.own_request_decided with its decision. */
async function refundDecisionAllowed(tx: Tx, ctx: { user: { id: string }; actor: Parameters<typeof soleRefundApprover>[1] } & Parameters<typeof refuse>[0], path: string,
  r: { requested_by: string | null; recorded_by: string | null }, providerId: string, amount: number, ownReason: string | undefined): Promise<boolean> {
  const own = r.requested_by === ctx.user.id || r.recorded_by === ctx.user.id
  if (own ? !(await soleRefundApprover(tx, ctx.actor, ctx.user.id, amount)) : !can(ctx.actor, 'admin.refunds.decide', { amountPence: amount, createdBy: r.requested_by })) {
    const why = own && can(ctx.actor, 'admin.refunds.decide', { amountPence: amount }) ? new TRPCError({ code: 'FORBIDDEN', message: ownRefundRefused(ctx.actor) }) : null
    await refuse(ctx, 'admin.refunds.decide', providerId, path).catch((error) => {
      throw why ?? error
    })
  }
  if (own && !ownReasonOk(ownReason)) throw fieldError('ownReason', OWN_REASON_ERROR)
  return own
}

/** What our team's decision tells the customer and the provider, by bell (M5-15; the emails are M5-17). The customer: a learner's
 *  request either way, our own refund only once approved (a declined one was never theirs to know). The provider: a learner's request
 *  decided instead of it, or one it accepted that we declined, to the roles that answer requests; our own refund approved (Q1, the user
 *  19 Dec), to the roles that see money, with no reason (H1). Every provider notice names its provider. */
async function refundBells(tx: Tx, x: { o: OrderRow; provider: string; buyer: string | null; askedBy: string; requestedBy: string | null; may: string; approved: boolean; amount: number; back: HowBack | null }) {
  const amount = `£${pounds(x.amount)}`
  const learner = x.askedBy === 'learner' ? x.requestedBy : x.approved ? x.buyer : null
  if (learner) {
    const way = x.o.method === 'bnpl' ? 'Klarna account' : 'card'
    const b = x.back
    const title = !x.approved
      ? 'ReadTraining didn’t approve your refund request'
      : b?.via === 'stripe' && b.wallet > 0
        ? `ReadTraining is refunding you ${amount}: £${pounds(Math.round(b.wallet * 100))} is in your wallet now, and we’ll email you when the rest is on its way to your ${way}`
        : b?.via === 'stripe'
          ? `ReadTraining is refunding you ${amount}. We’ll email you when it is on its way to your ${way}`
          : b?.via === 'bank'
            ? `ReadTraining is refunding you ${amount} by bank transfer`
            : b && b.wallet > 0
              ? `ReadTraining is refunding you ${amount}: it’s in your wallet now`
              : `ReadTraining is refunding you ${amount}`
    await addNotice(tx, learner, { kind: 'learner.refund', title, link: `/account/bookings/${x.o.ref}` })
  }
  if (x.askedBy === 'learner' && (x.may === 'instead' || (x.may === 'accepted' && !x.approved))) {
    const title = x.may === 'instead'
      ? x.approved ? `${x.provider}: ReadTraining decided the refund request on ${x.o.ref} for you and is refunding ${amount}` : `${x.provider}: ReadTraining decided the refund request on ${x.o.ref} for you and declined it`
      : `${x.provider}: ReadTraining didn’t approve the refund you accepted on ${x.o.ref}`
    await addNotice(tx, await providerRecipients(tx, x.o.provider_id, 'provider.refunds.decide'), { kind: 'provider.refund', title, link: `/provider/requests?ref=${encodeURIComponent(x.o.ref)}` })
  }
  if (x.askedBy !== 'learner' && x.approved) {
    await addNotice(tx, await providerRecipients(tx, x.o.provider_id, 'provider.finance.view'), { kind: 'provider.refund', title: `${x.provider}: ReadTraining is refunding ${x.o.ref} (${amount})`, link: `/provider/orders/${encodeURIComponent(x.o.ref)}` })
  }
}

const DISPUTE_STATUS = ['open', 'won', 'lost'] as const
export const disputesRouter = createTRPCRouter({
  list: adminProcedure('admin.orders.view')
    .input(z.object({ status: z.enum(DISPUTE_STATUS).optional(), q: z.string().trim().max(120).optional() }))
    .query(async ({ ctx, input }) => {
      // the search (the user, 29 Dec), as the Refunds list's: the order (RT-), its payment (BK-), the customer, the course, the
      // provider, Stripe's dispute id; the tab counts follow it
      const like = input.q ? likeOf(input.q) : null
      const searched = like ? sql`(o.ref ilike ${like} or o.buyer_name ilike ${like} or o.buyer_email ilike ${like} or coalesce(o.buyer_company, '') ilike ${like}
        or o.course_title ilike ${like} or g.name ilike ${like} or coalesce(d.stripe_dispute_id, '') ilike ${like}
        or exists (select 1 from public.payments pm where pm.id = o.payment_id and pm.ref ilike ${like}))` : sql`true`
      const rows = await ctx.db.execute<{ id: string; amount_pence: number; reason: string; status: string; evidence_due: string; created_at: string; closed_at: string | null; ref: string; buyer_name: string; course_title: string; provider: string; stripe: boolean; stripe_status: string | null; stripe_reason: string | null; fee: number | null; charged: number }>(sql`
        select d.id, d.amount_pence, d.reason, d.status, to_char(d.evidence_due, 'YYYY-MM-DD') evidence_due, d.created_at, d.closed_at, o.ref, o.buyer_name, o.course_title, g.name provider, d.stripe_dispute_id is not null stripe,
          d.stripe_status, d.stripe_reason, d.stripe_fee_pence fee, (select -coalesce(sum(l.provider_pence), 0)::int from ${ledgerEntries} l where l.type = 'charge' and l.dispute_id = d.id) charged
        from ${disputes} d join ${orders} o on o.id = d.order_id join ${organisations} g on g.id = o.provider_id
        where ${searched} ${input.status ? sql`and d.status = ${input.status}` : sql``}
        order by (d.status = 'open') desc, d.evidence_due, d.created_at desc limit 300`)
      const [counts] = await ctx.db.execute<Record<(typeof DISPUTE_STATUS)[number], number>>(sql`
        select count(*) filter (where d.status = 'open')::int open, count(*) filter (where d.status = 'won')::int won, count(*) filter (where d.status = 'lost')::int lost
        from ${disputes} d join ${orders} o on o.id = d.order_id join ${organisations} g on g.id = o.provider_id where ${searched}`)
      return { counts, disputes: rows.map((d) => ({ id: d.id, amount: d.amount_pence / 100, reason: d.reason, status: d.status, evidenceDue: d.evidence_due, at: new Date(d.created_at).toISOString(), closedAt: d.closed_at && new Date(d.closed_at).toISOString(), order: { ref: d.ref, buyer: d.buyer_name, course: d.course_title }, provider: d.provider, stripe: d.stripe, stripeStatus: d.stripe_status, stripeReason: d.stripe_reason, fee: d.fee === null ? null : d.fee / 100, chargedToProvider: d.charged / 100 })) }
    }),

  // A card dispute (chargeback) on an order: the amount is held back from the provider's payout until it is won or lost.
  open: adminProcedure('admin.disputes.manage')
    .input(z.object({ orderId: z.string().uuid(), amountPence: pence, reason: text(3, 500, 'what the dispute is about'), evidenceDue: day }))
    .mutation(async ({ ctx, input }) => {
      const out = await ctx.db.transaction(async (tx) => {
        const o = await lockOrder(tx, input.orderId)
        if (!tookMoney(o)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Only a paid booking can be disputed.' })
        if (!DISPUTABLE.includes(o.method)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Only card, Klarna and payment-link payments can be disputed.' })
        // one open dispute per booking (the review of Phase 4, the user 21 Dec): a second (ours beside Stripe's, or two of ours) would hold and,
        // if lost, reverse more than the bank took, and tell the provider twice
        const [open] = await tx.execute<{ stripe: string | null }>(sql`select stripe_dispute_id stripe from ${disputes} where order_id = ${o.id}::uuid and status = 'open' limit 1`)
        if (open) throw new TRPCError({ code: 'BAD_REQUEST', message: `A dispute is already open on this booking (${open.stripe ? `Stripe ${open.stripe}` : 'recorded by our team'}): decide that one.` })
        // what the buyer paid and hasn't had back, less a dispute open on it: an open refund request doesn't lower it (the bank has taken
        // the money, so that request is to be declined), as Stripe's own disputes are recorded (outside review #4, #17)
        const m = await moneyOf(tx, o)
        const most = Math.max(0, m.paid - m.given - m.openDisputes)
        if (input.amountPence > most) throw fieldError('amountPence', `Enter £${(most / 100).toFixed(2)} or less: that is what the customer paid and hasn’t had back.`)
        const [row] = await tx.insert(disputes).values({ orderId: o.id, amountPence: input.amountPence, reason: input.reason, evidenceDue: input.evidenceDue, openedBy: ctx.user.id }).returning({ id: disputes.id })
        // the booking waits for the outcome: out of any payout not sent yet (plan M12, QA AR-6)
        await takeOutOfPayouts(tx, o, { userId: ctx.user.id, ip: ctx.ip }, 'dispute')
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: o.provider_id, action: 'admin.dispute_opened', targetType: 'order', targetId: o.ref, metadata: { pounds: (input.amountPence / 100).toFixed(2), reason: input.reason }, ip: ctx.ip })
        if (m.openRefunds) await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: o.provider_id, action: 'stripe.dispute_refund_open', targetType: 'order', targetId: o.ref, metadata: { pounds: pounds(m.openRefunds), note: 'Decline the open refund request: the bank has taken the money for the dispute.' }, ip: null })
        return { id: row.id }
      })
      // the provider is asked for evidence (M5-20: a bank claim that didn't come through Stripe needs it too)
      await afterDisputeChange(ctx.db, out.id)
      return out
    }),

  // Won: nothing changes. Lost: the amount is reversed in the ledger ("dispute") and the order shows it.
  close: adminProcedure('admin.disputes.manage')
    .input(z.object({ id: z.string().uuid(), outcome: z.enum(['won', 'lost']) }))
    .mutation(async ({ ctx, input }) => {
      let held: string[] = []
      const out = await ctx.db.transaction(async (tx) => {
        const [d] = await tx.execute<{ id: string; order_id: string; amount_pence: number; status: string; stripe: boolean }>(sql`select id, order_id, amount_pence, status, stripe_dispute_id is not null stripe from ${disputes} where id = ${input.id}::uuid for update`)
        if (!d) throw notFound('dispute')
        if (d.status !== 'open') throw new TRPCError({ code: 'BAD_REQUEST', message: 'This dispute is already closed.' })
        // one Stripe told us of is closed by Stripe's own decision only, so our records never say won while Stripe still holds the money
        // (a refund then approved would pay the buyer twice) or lost when Stripe gave it back (QA 15 Dec, decided 16 Dec 2026)
        if (d.stripe) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This dispute is with Stripe: it closes here by itself when Stripe decides it. Answer it in Stripe’s dashboard.' })
        const o = await lockOrder(tx, d.order_id)
        await tx.execute(sql`update ${disputes} set status = ${input.outcome}, closed_by = ${ctx.user.id}::uuid, closed_at = now() where id = ${d.id}::uuid`)
        if (input.outcome === 'lost') await giveBack(tx, o, 'dispute', d.amount_pence, { disputeId: d.id }, 'Dispute lost', ctx.user.id)
        const rest = input.outcome === 'lost' ? await closeWaitingAfterLostDispute(tx, o, d.id) : null
        // a hand dispute lost (the user 21 Dec): its record can't show whether the bank's claim also covered a refund waiting on this
        // booking (its amount was capped at what was left, the waiting refund left out), so each one is held for our team to check; the
        // rest just refunded by this loss is not one of them (the architect's pre-push review #1: it went out by itself as the rule says)
        if (input.outcome === 'lost') held = await holdForCheck(tx, o, d.id, rest)
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: o.provider_id, action: input.outcome === 'won' ? 'admin.dispute_won' : 'admin.dispute_lost', targetType: 'order', targetId: o.ref, metadata: { pounds: (d.amount_pence / 100).toFixed(2) }, ip: ctx.ip })
        return { ok: true }
      })
      // the refunds team is told to check each held refund (refundEmails.mts afterRefundChange: admin-refund-check)
      for (const id of held) await afterRefundChange(ctx.db, id)
      // the provider: won or lost (M5-20)
      await afterDisputeChange(ctx.db, input.id)
      return out
    }),
})
