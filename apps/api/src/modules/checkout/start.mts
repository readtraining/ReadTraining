import { TRPCError } from '@trpc/server'
import type Stripe from 'stripe'
import { z } from 'zod'

import { ledgerEntries, orderDelegates, orderExtras, orders, payments, sql, walletEntries } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import { learnerOnDate, type DateSeen } from '../../lib/bookings.mjs'
import { termsVersion } from '../../lib/sellers.mjs'
import { formatPostcode } from '../../lib/postcode.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { splitOf } from '../../lib/money.mjs'
import { requireStripe, stripe } from '../../lib/stripe.mjs'
import { customerFor } from '../../lib/stripeCustomer.mjs'
import { defaultCommission } from '../admin/commission.mjs'
import { feeFor, fees, newRef } from '../admin/money.mjs'
import { existingAccount } from './account.mjs'
import { afterPayment } from './after.mjs'
import { couponHoldsSql, couponState, releasableHolders } from './couponUses.mjs'
import { giveWalletBack } from './holds.mjs'
import { isLinkSql } from './linkRules.mjs'
import { klarnaFits, payLaterOf } from './payLater.mjs'
import { COUPON_WORDS, couponCode, FIRST_AID_NAME, loadQuote, MAX_LINES, priceQuote, quoteInput, shareOut, type QuoteLine } from './quote.mjs'
import { endLapsed, endOwnLapsed } from './tidy.mjs'

// Starting a payment (M4-26, the brief's steps 4–6): the learner pressed Pay. The browser sends what it is booking (each line's date
// or self-paced course, package and places: never a price), the code applied, the billing details, the company, one learner per
// place, whether to use their wallet, the total it showed and a key for this attempt. In ONE transaction the server:
//   1. locks what it books, always in the same order so two checkouts can't deadlock: the courses (for share, as a staff booking
//      does), then the dates (for update), each list by id, then the coupon, then the learner's wallet;
//   2. works the quote out again from the database (lib quote.mts), now that nothing it reads can change: a date that can't be sold,
//      too few places (other people's held places count, lib/bookings.mts) or a coupon whose last use is being paid for stops it,
//      and a total different from the one shown says "The price has changed";
//   3. checks the learners (one per place, each with their own name, email and phone; no email twice on one date, in this booking
//      or any other paid or still being paid) and the company;
//   4. saves one payment and one order per line, pending, each with its price, both discounts (all of it Read Training's, plan D4),
//      its share of the wallet, the VAT, the frozen fee and commission rates (M6), the package, the buyer, billing address, company,
//      learners and the seller as it stood (name, VAT number, town, its terms: the receipt, R1); the places are held 15 minutes
//      (payments.hold_expires_at, B4–B5) and the wallet credit used is taken now (W6);
//   5. logs it.
// After the commit, Stripe's payment is created for what the card pays (never inside the transaction: a slow Stripe never holds a
// date's lock), with our payment's id on it; the webhook marks it paid (M4-28, the brief's rule 8), never the browser.
// Nothing to charge (a 100% coupon, or wallet credit covering it all) is booked at once with no Stripe, and 1p–29p, which Stripe
// can't charge, is booked free with Read Training covering the pennies (M16): markPaid, the same step the webhook takes.
// Pressing Pay twice: the attempt's key (payments.idempotency_key, unique) answers with the payment it already made, and Stripe's
// own idempotency key makes its payment once. Starting again after changing the basket cancels the earlier attempt (its key,
// which only that browser has, is the proof), so its held places come back at once.

type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]
const HOLD_MINUTES = 15
const STRIPE_MINIMUM_PENCE = 30 // Stripe can't charge less than 30p (M16)

const fieldError = (field: string, message: string) => new TRPCError({ code: 'BAD_REQUEST', message, cause: Object.assign(new Error(message), { field }) })
const refused = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message })
const digits = (v: string) => v.replace(/\D/g, '')
const text = (max: number, what: string) => z.string().trim().min(1, `Enter ${what}.`).max(max, `Keep ${what} to ${max} characters or fewer.`)
const email = z.string().trim().toLowerCase().max(254).email('Enter an email address in the correct format, like name@example.com.')
const phone = z.string().trim().max(30).refine((v) => digits(v).length >= 10, 'Enter a phone number, like 07700 900 982.')
// the checkout's own postcode rule (apps/web/lib/checkout.js validPostcode)
const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i

export const COMPANY_SIZES = ['1-9', '10-49', '50-249', '250+'] as const
export const startInput = quoteInput.omit({ own: true }).extend({
  key: z.string().uuid(), // this attempt (the browser keeps it while the basket stays the same)
  replaces: z.string().uuid().nullish(), // the browser's earlier attempt, when the basket changed since
  seenTotalPence: z.number().int().min(0), // the total the checkout showed (before any wallet credit)
  useWallet: z.boolean().default(false),
  seenWalletPence: z.number().int().min(0).optional(), // the wallet credit the checkout showed being used (M4-44)
  // how the learner pays what is left (M4-52): card (with Apple Pay and Google Pay), or Klarna's "Pay in 3" where it is offered
  method: z.enum(['card', 'klarna']).default('card'),
  buyer: z.object({
    firstName: text(80, 'your first name'),
    lastName: text(80, 'your last name'),
    email,
    phone,
    street: text(200, 'your street address'),
    city: text(100, 'your town or city'),
    // extra or missing spaces typed are fine (QA 26-3, L-4): saved in capitals with its one space ("sw1a   1aa", "sw1a1aa" → "SW1A 1AA")
    postcode: z
      .string()
      .trim()
      .max(16, 'Enter a real postcode, like SW1A 1AA.')
      .regex(POSTCODE, 'Enter a real postcode, like SW1A 1AA.')
      .transform(formatPostcode),
  }),
  company: z.object({ name: text(120, 'your company name'), role: text(80, 'your role at the company'), size: z.enum(COMPANY_SIZES) }).nullish(),
  // one per place: `line` is the line's position in `lines`
  learners: z
    // `firstAid`: the learner's answer to the SIA first aid question, on a line whose quote asks it (`QuoteLine.firstAid`)
    .array(z.object({ line: z.number().int().min(0).max(MAX_LINES - 1), firstName: text(80, 'the learner’s first name'), lastName: text(80, 'the learner’s last name'), email, phone, firstAid: z.enum(['have', 'need']).optional() }))
    .max(5000),
})
export type StartInput = z.infer<typeof startInput>
export type StartResult = { ref: string; paid: boolean; clientSecret: string | null; chargePence: number; holdExpiresAt: string | null }

type PaymentRow = { id: string; ref: string; status: string; amount_pence: number; wallet_pence: number; stripe_payment_intent_id: string | null; hold_expires_at: string | null; held: boolean }
const PAYMENT = sql`id, ref, status::text status, amount_pence, wallet_pence, stripe_payment_intent_id, hold_expires_at, (hold_expires_at > now()) held`

// ---- the step a payment takes when it is paid: at once for nothing to charge, and from Stripe's webhook (M4-28) ----------------
/**
 * Marks a pending payment paid with all its orders: each order's purchase goes into the ledger (its full-price split, with the
 * discount Read Training paid), each coupon that took something off counts one use, the wallet credit taken stays spent, and it is
 * logged. Under the payment's row lock; a payment already paid is left as it is (false), so Stripe sending its event twice, or a
 * £0 booking and a retry, change nothing.
 */
// `by`: the signed-in learner who paid (a £0 booking at Pay); null when Stripe's webhook marks it paid (logged as the system, never as
// the account a guest's booking went into: QA 55-2)
export async function markPaid(tx: Tx, paymentId: string, stripePaid: { chargeId?: string | null } = {}, by: string | null = null): Promise<boolean> {
  const [p] = await tx.execute<PaymentRow>(sql`select ${PAYMENT} from public.payments where id = ${paymentId}::uuid for update`)
  if (!p || p.status !== 'pending') return false
  await tx.execute(sql`update public.payments set status = 'paid', paid_at = now(), stripe_charge_id = coalesce(${stripePaid.chargeId ?? null}, stripe_charge_id), updated_at = now() where id = ${p.id}::uuid`)
  const paid = await tx.execute<{ id: string; ref: string; provider_id: string; gross_pence: number; discount_pence: number; fee_bps: number; commission_bps: number; coupon_id: string | null; course_id: number; cohort_id: string | null; package_name: string | null; buyer_user_id: string | null }>(sql`
    update public.orders set status = 'paid', updated_at = now() where payment_id = ${p.id}::uuid and status = 'pending'
    returning id, ref, provider_id, gross_pence, discount_pence, fee_bps, commission_bps, coupon_id, course_id, cohort_id, package_name, buyer_user_id`)
  for (const o of paid) {
    await tx.insert(ledgerEntries).values({ type: 'purchase', providerId: o.provider_id, orderId: o.id, ...splitOf(o.gross_pence, o.fee_bps, o.commission_bps), discountPence: o.discount_pence, note: `Booking ${p.ref}` })
  }
  // a coupon counts once per booking, and only where it took something off (an order keeps the coupon only then)
  const used = [...new Set(paid.flatMap((o) => (o.coupon_id ? [o.coupon_id] : [])))]
  for (const id of used) {
    const [c] = await tx.execute<{ code: string; used: number; usage_limit: number | null }>(sql`update public.coupons set used = used + 1, updated_at = now() where id = ${id}::uuid returning code, used, usage_limit`)
    // past its limit (a use reserved by a payment that still went through after another took it): booked as paid for, and our team
    // told (Important; F1, 16 Dec 2026)
    if (c?.usage_limit !== null && c && c.used > c.usage_limit) {
      await logActivity(tx, { actorUserId: null, actorIdentity: 'system', action: 'checkout.coupon_over_limit', targetType: 'coupon', targetId: id, metadata: { code: c.code, used: c.used, limit: c.usage_limit, payment: p.ref }, ip: null })
    }
  }
  await leaveBasket(tx, paid)
  await logActivity(tx, { actorUserId: by, actorIdentity: by ? 'student' : 'system', action: 'checkout.paid', targetType: 'payment', targetId: p.ref, metadata: { pounds: (p.amount_pence / 100).toFixed(2), ...(p.wallet_pence > 0 ? { walletPounds: (p.wallet_pence / 100).toFixed(2) } : {}), orders: paid.length } })
  return true
}

// The booked lines leave the buyer's basket kept on their account (M4-20, saved_baskets), with the payment, whichever way it was paid:
// the browser takes them out of its own copy after Pay, but the account's copy kept them, so a booked course came back whenever the
// browser read the account's basket again (another tab, signing in again; QA, 11 Dec). A line is its date (or `sp-<course>` for
// self-paced) and its package, as the basket keys it (lib/basket.js lineKey); the rest of the basket stays.
type BookedLine = { course_id: number; cohort_id: string | null; package_name: string | null; buyer_user_id: string | null }
type SavedLine = { sessionId?: unknown; bundle?: { name?: unknown } | null }
const bookedKey = (session: string, pkg: string) => `${session}|${pkg.trim().slice(0, 60).toLowerCase()}`
export async function leaveBasket(tx: Tx, booked: BookedLine[]) {
  const buyers = [...new Set(booked.flatMap((o) => (o.buyer_user_id ? [o.buyer_user_id] : [])))]
  for (const userId of buyers) {
    const [row] = await tx.execute<{ items: unknown }>(sql`select items from public.saved_baskets where user_id = ${userId}::uuid for update`)
    if (!row || !Array.isArray(row.items)) continue
    const gone = new Set(booked.filter((o) => o.buyer_user_id === userId).map((o) => bookedKey(o.cohort_id ?? `sp-${o.course_id}`, o.package_name ?? '')))
    const keyOf = (l: SavedLine) => bookedKey(typeof l.sessionId === 'string' ? l.sessionId : '', typeof l.bundle?.name === 'string' ? l.bundle.name : '')
    const left = (row.items as SavedLine[]).filter((l) => !gone.has(keyOf(l)))
    if (left.length !== row.items.length) await tx.execute(sql`update public.saved_baskets set items = ${JSON.stringify(left)}::jsonb, updated_at = now() where user_id = ${userId}::uuid`)
  }
}

// ---- an earlier attempt, given up ---------------------------------------------------------------------------------------------------
// A pending payment the browser has replaced (its basket changed): cancelled, its orders failed, its places free at once, its
// wallet credit given back. Its Stripe payment is cancelled after the commit (cancelStripe). One already paid is left alone.
async function giveUp(tx: Tx, p: PaymentRow, actor: string | null) {
  await tx.execute(sql`update public.payments set status = 'cancelled', hold_expires_at = null, updated_at = now() where id = ${p.id}::uuid`)
  await tx.execute(sql`update public.orders set status = 'failed', updated_at = now() where payment_id = ${p.id}::uuid and status = 'pending'`)
  await giveWalletBack(tx, p.id, `Booking ${p.ref} not paid`)
  await logActivity(tx, { actorUserId: actor, actorIdentity: actor ? 'student' : 'system', action: 'checkout.replaced', targetType: 'payment', targetId: p.ref, metadata: {} })
}
async function cancelStripe(intentId: string | null) {
  if (!intentId || !stripe) return
  await stripe.paymentIntents.cancel(intentId).catch(() => {}) // already cancelled, or Stripe out of reach: it expires on its own
}

// Stripe's payment for a pending booking: made once (Stripe's idempotency key is the payment's id), for what the card pays, with
// our ids on it so the webhook finds the booking (M4-28). Its id and mode are kept on the payment.
// `customer`: a signed-in learner's Stripe customer (M4-43), so the form can pay with a saved card and save a new one
async function stripeFor(db: typeof Db, p: { id: string; ref: string; amount_pence: number; stripe_payment_intent_id: string | null }, customer: string | null = null): Promise<string> {
  const s = requireStripe()
  // the way of paying chosen at Pay, as its orders were saved (Klarna's are 'bnpl', with Klarna's fee): Stripe's payment allows only
  // that one, so what is paid always matches the fee frozen on the orders (card brings Apple Pay and Google Pay with it)
  const [m] = await db.execute<{ klarna: boolean }>(sql`select coalesce(bool_or(method = 'bnpl'), false) klarna from public.orders where payment_id = ${p.id}::uuid`)
  const intent = p.stripe_payment_intent_id
    ? await s.paymentIntents.retrieve(p.stripe_payment_intent_id)
    : await s.paymentIntents.create(
        { amount: p.amount_pence, currency: 'gbp', allowed_payment_method_types: [m?.klarna ? 'klarna' : 'card'], ...(customer ? { customer } : {}), description: `ReadTraining booking ${p.ref}`, metadata: { payment_id: p.id, ref: p.ref } },
        { idempotencyKey: `checkout-${p.id}` },
      )
  if (!p.stripe_payment_intent_id) {
    await db.execute(sql`update public.payments set stripe_payment_intent_id = ${intent.id}, livemode = ${intent.livemode}, updated_at = now() where id = ${p.id}::uuid and stripe_payment_intent_id is null`)
  }
  if (!intent.client_secret) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'We couldn’t start the card payment. Please try again.' })
  return intent.client_secret
}
const stripeOrSay = async (db: typeof Db, p: Parameters<typeof stripeFor>[1], userId: string | null = null) => {
  try {
    // a signed-in learner's own Stripe customer (their saved cards: M4-43); a guest's payment has none
    const customer = userId && !p.stripe_payment_intent_id ? await customerFor(db, userId).catch(() => null) : null
    return await stripeFor(db, p, customer)
  } catch (e) {
    if (e instanceof TRPCError) throw e
    // Stripe out of reach: the booking stays pending (its places held) and Pay again tries again, with the same key
    console.error(`checkout.start: Stripe for ${p.ref}: ${(e as Stripe.errors.StripeError)?.type ?? 'error'}`)
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'We couldn’t reach the card payment service. Your places are held for 15 minutes: please press Pay again.' })
  }
}
const answer = (p: PaymentRow, clientSecret: string | null): StartResult => ({
  ref: p.ref,
  paid: p.status === 'paid',
  clientSecret,
  chargePence: p.amount_pence,
  holdExpiresAt: p.hold_expires_at ? new Date(p.hold_expires_at).toISOString() : null,
})

// A limited coupon whose last use is held only by bookings walked away from (their hold over the tidy-up's grace hour; couponUses.mts
// 'release'): as many of them as it takes are ended now, as the daily tidy-up ends them (tidy.mts endLapsed: Stripe's payment
// cancelled first), so the coupon is free for this Pay without a faster tidy-up (F1, 16 Dec 2026). Before Pay's transaction, so no
// lock is held while Stripe is asked. One paid or still being paid at Stripe keeps its use (Pay then refuses the code under its
// locks); Stripe out of reach: try again.
async function freeCoupon(db: typeof Db, code: string) {
  const [c] = await db.execute<{ id: string; usage_limit: number | null; used: number; reserved: number; releasable: number }>(sql`
    select id, usage_limit, used, ${couponHoldsSql(sql`coupons.id`, 'reserved')} reserved, ${couponHoldsSql(sql`coupons.id`, 'releasable')} releasable
    from public.coupons where code = ${code} and active`)
  if (!c || couponState({ limit: c.usage_limit, used: c.used, reserved: c.reserved, releasable: c.releasable }) !== 'release') return
  let needed = c.used + c.reserved + c.releasable - c.usage_limit! + 1
  for (const p of await releasableHolders(db, c.id)) {
    if (needed <= 0) return
    const done = await endLapsed(db, p)
    if (done === 'skipped') throw new TRPCError({ code: 'CONFLICT', message: `We couldn’t check the code ${code} just now. Try again in a moment.` })
    if (done === 'ended') needed--
  }
}

// ---- checkout.start ------------------------------------------------------------------------------------------------------------
export async function startCheckout(db: typeof Db, input: StartInput, who: { userId: string | null; email: string | null; ip: string | null }): Promise<StartResult> {
  // the same attempt again (Pay pressed twice, a retry after Stripe was out of reach): its payment as it is
  const [again] = await db.execute<PaymentRow>(sql`select ${PAYMENT} from public.payments where idempotency_key = ${input.key}`)
  if (again) return resume(db, again, who.userId)

  // a signed-in learner's booking is theirs: their account's email (plan B2); a guest's is the email typed
  const buyerEmail = who.userId && who.email ? who.email.toLowerCase() : input.buyer.email
  const code = couponCode(input.coupon)
  // each line's first aid is counted from its learners' own answers (never a number the browser sends): the quote charges the
  // course's first aid price for each who needs it (decided 14 Dec 2026)
  const lines = input.lines.map((l, i) => ({ ...l, firstAidNeed: input.learners.filter((x) => x.line === i && x.firstAid === 'need').length }))
  if (!lines.length) throw refused('Choose at least one course to book.')
  checkLearners(input)

  // an earlier attempt the browser replaces: its Stripe payment is checked first, so one that has just been paid is never cancelled
  let replaced: PaymentRow | null = null
  if (input.replaces && input.replaces !== input.key) {
    const [old] = await db.execute<PaymentRow>(sql`select ${PAYMENT} from public.payments where idempotency_key = ${input.replaces}`)
    if (old?.status === 'pending') {
      const intent = old.stripe_payment_intent_id && stripe ? await stripe.paymentIntents.retrieve(old.stripe_payment_intent_id).catch(() => null) : null
      if (intent && ['succeeded', 'processing', 'requires_capture'].includes(intent.status)) {
        throw refused('Your earlier payment for this basket has gone through. Check your email for its confirmation before paying again.')
      }
      replaced = old
    }
  }

  // a signed-in learner's own bookings whose hold ended with wallet credit on them give it back first, so the balance spent below
  // is right (M4-31, W6; in their own small transactions, before this one takes its locks)
  if (who.userId) await endOwnLapsed(db, who.userId)
  // the coupon's last use held only by bookings their buyers walked away from: freed first (F1)
  if (code) await freeCoupon(db, code)
  // whose booking it is: the signed-in learner's, or, booked without signing in, the account the email already has, if any (M4-55,
  // plan B2: shown to its owner once signed in; a new email gets its account once the booking is paid, account.mts)
  const owner = who.userId ?? (await existingAccount(db, buyerEmail))

  const settings = await fees(db)
  const fallbackCommission = (await defaultCommission(db)).bps
  const ref = await newRef(db, 'BK')

  let result: { payment: PaymentRow; paidNow: boolean }
  try {
    result = await db.transaction(async (tx) => {
      if (replaced) {
        const [still] = await tx.execute<PaymentRow>(sql`select ${PAYMENT} from public.payments where id = ${replaced.id}::uuid for update`)
        if (still?.status === 'pending') await giveUp(tx, still, who.userId)
      }
      // 1. the locks, in one order
      const cohortIds = [...new Set(lines.flatMap((l) => (l.cohortId ? [l.cohortId] : [])))].sort()
      const dated = cohortIds.length
        ? await tx.execute<{ id: string; course_id: number }>(sql`select id, course_id from public.cohorts where id in (${sql.join(cohortIds.map((id) => sql`${id}::uuid`), sql`, `)})`)
        : []
      const courseIds = [...new Set([...dated.map((d) => d.course_id), ...lines.flatMap((l) => (l.courseId ? [l.courseId] : []))])].sort((a, b) => a - b)
      if (courseIds.length) await tx.execute(sql`select 1 from public.courses where id in (${sql.join(courseIds.map((id) => sql`${id}`), sql`, `)}) order by id for share`)
      // each date's days, times and venue as they are now, under its lock: kept on its order as what the buyer saw (F2)
      const seen = new Map(cohortIds.length
        ? (await tx.execute<{ id: string; sessions: DateSeen['sessions']; venue_id: string | null }>(sql`select id, sessions, venue_id from public.cohorts where id in (${sql.join(cohortIds.map((id) => sql`${id}::uuid`), sql`, `)}) order by id for update`)).map((d) => [d.id, { sessions: d.sessions, venueId: d.venue_id }])
        : [])
      const [coupon] = code ? await tx.execute<{ id: string; code: string }>(sql`select id, code from public.coupons where code = ${code} for update`) : []
      if (who.userId) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`wallet:${who.userId}`}))`)

      // 2. the quote again, under the locks (places are read after them, lib/bookings.mts placesBookedOn)
      const data = await loadQuote(tx, lines, code, who.userId)
      const q = priceQuote(lines, data, code)
      // the code changed since the basket applied it (the box refuses these, so only a change in between reaches Pay): its own reason,
      // not "the price has changed" (F1): turned off or not started, used up (a walked-away holder's payment had gone through after
      // all), its last use held by someone still paying, or held by a booking freeCoupon couldn't end (still being paid at Stripe)
      const codeNow = q.coupon && (['invalid', 'expired', 'in_use'] as const).some((k) => k === q.coupon!.kind) ? q.coupon.problem : q.coupon?.kind === null && data.coupon?.state === 'release' ? COUPON_WORDS.inUse : null
      if (codeNow) throw refused(`${code}: ${codeNow} Remove the code to pay without it.`)
      const stuck = q.lines.find((l) => l.problem)
      // the course first, then the server's reason as it stands (a sentence or two: QA 32-2)
      if (stuck) throw refused(`${stuck.title ?? 'A course in your basket'}: ${stuck.problem!.replace(/\.?$/, '.')} Go back to your basket to change it.`)
      checkFirstAid(input, q.lines.map((l) => l.firstAid))
      if (q.totalPence !== input.seenTotalPence) {
        throw new TRPCError({ code: 'CONFLICT', message: `The price has changed since you opened the checkout: the total is now £${(q.totalPence / 100).toFixed(2)}. Check it, then press Pay again.` })
      }
      // one person once per date across bookings too (QA FT-2: the same basket paid again from a second tab, or a learner booked again
      // by someone else): a learner already on the date, paid (online or by our team) or with a place still being paid for, is
      // refused. Read under the dates' locks, so two Pays at the same moment can't both pass.
      const onDates = input.learners.flatMap((x) => {
        const l = lines[x.line]
        return l?.cohortId ? [{ cohort: l.cohortId, email: x.email, name: `${x.firstName} ${x.lastName}`.trim() }] : []
      })
      const taken = await learnerOnDate(tx, onDates)
      if (taken) {
        const name = onDates.find((x) => x.email === taken.email)?.name || taken.email
        const mine = taken.buyerEmail === buyerEmail || (who.userId !== null && taken.buyerUserId === who.userId)
        // the buyer's own booking (another tab or window): what it is and its reference; someone else's: nothing about it, not
        // even that it exists (QA FT-6: typing a person's email must not tell a stranger where they are booked)
        if (!mine) throw refused(`${name} can’t be booked on this date. Check their email address, or choose another date.`)
        // held by a payment link (M5-38): until it is paid or ends, which can be a day, not 15 minutes
        const [byLink] = taken.held ? await tx.execute<{ link: boolean }>(sql`select ${isLinkSql(sql`p.id`)} link from public.payments p where p.ref = ${taken.ref}`) : []
        throw refused(taken.held && byLink?.link
          ? `${name} already has a place on this date waiting for payment by payment link (booking ${taken.ref}). Pay it from the link in your email, or ask whoever sent it to cancel it.`
          : taken.held
          ? `${name} already has a place on this date that is being paid for (booking ${taken.ref}). If that was you in another tab or window, check your email for its confirmation; otherwise try again in 15 minutes.`
          : `${name} is already booked on this date (booking ${taken.ref}). Each person can be booked once on a date: choose another learner or date.`)
      }

      // 3. the wallet (only what the learner's own wallet holds, W1–W6; never the browser's figure), then what the card pays
      let walletPence = 0
      if (input.useWallet && who.userId && q.totalPence > 0) {
        const [w] = await tx.execute<{ balance: number }>(sql`select coalesce(sum(amount_pence), 0)::int balance from public.wallet_entries where user_id = ${who.userId}::uuid`)
        walletPence = Math.max(0, Math.min(w.balance, q.totalPence))
      }
      // the balance changed since the checkout read it (credit added, or spent in another tab): asked again, never a surprise amount
      if (input.useWallet && input.seenWalletPence !== undefined && walletPence !== input.seenWalletPence) {
        throw new TRPCError({ code: 'CONFLICT', message: `Your wallet balance has changed since you opened the checkout: £${(walletPence / 100).toFixed(2)} of it can be used now. Check the total, then press Pay again.` })
      }
      let charge = q.totalPence - walletPence
      // 1p–29p: Stripe can't charge it, so it is booked free and Read Training covers the pennies (M16), as part of its discount
      const pennies = charge > 0 && charge < STRIPE_MINIMUM_PENCE ? charge : 0
      charge -= pennies
      // Klarna only where it is offered for what is left to pay (payLater.mts: switched on, from its minimum to Klarna's own most)
      const klarna = input.method === 'klarna' && charge > 0
      if (klarna && !klarnaFits(payLaterOf(settings), charge)) throw refused('Klarna isn’t available for this booking. Choose card to pay.')

      // each line's money: discount = the coupon's and Skill Saver's (and any pennies covered), all Read Training's (D4)
      const paidOf = q.lines.map((l) => l.totalPence! - l.discountPence - l.saverPence)
      const penniesOff = pennies ? shareOut(pennies, paidOf.map((p, i) => p - shareOut(walletPence, paidOf)[i])) : paidOf.map(() => 0)
      const walletOff = shareOut(walletPence, paidOf)

      // the sellers as they stand (one query for the basket)
      const sellers = new Map(
        (
          await tx.execute<{ course_id: number; organisation_id: string; name: string; vat_registered: boolean; vat_number: string | null; city: string | null; commission_bps: number | null; cancellation_policy: string | null; booking_terms: string | null }>(sql`
            select c.id course_id, o.id organisation_id, o.name, o.vat_registered, o.vat_number, o.city, o.commission_bps, o.cancellation_policy, o.booking_terms
            from public.courses c join public.organisations o on o.id = c.organisation_id
            where c.id in (${sql.join([...new Set(q.lines.map((l) => l.courseId!))].map((id) => sql`${id}`), sql`, `)})`)
        ).map((r) => [r.course_id, r]),
      )
      const termsOf = new Map<string, string | null>()
      for (const s of sellers.values()) if (!termsOf.has(s.organisation_id)) termsOf.set(s.organisation_id, await termsVersion(tx, s.organisation_id, s.cancellation_policy, s.booking_terms))

      // 4. the payment and its orders
      const discountTotal = q.lines.reduce((n, l) => n + l.discountPence + l.saverPence, 0) + pennies
      const [payment] = await tx
        .insert(payments)
        .values({ ref, buyerUserId: owner, buyerEmail, idempotencyKey: input.key, amountPence: charge, discountPence: discountTotal, walletPence, status: 'pending', holdExpiresAt: sql`now() + make_interval(mins => ${HOLD_MINUTES})` as unknown as Date })
        .returning({ id: payments.id })
      for (const [i, l] of q.lines.entries()) {
        const s = sellers.get(l.courseId!)!
        // each line by what was paid for it (QA 5 Dec): nothing (a £0 course, or a discount covering it all) is free, with no card fee;
        // only wallet credit is wallet; otherwise the card
        const owes = l.totalPence! - (l.discountPence + l.saverPence + penniesOff[i])
        const method = lineMethod(owes, walletOff[i], klarna)
        const [order] = await tx
          .insert(orders)
          .values({
            ref: await newRef(tx, 'RT'),
            channel: 'online',
            paymentId: payment.id,
            buyerUserId: owner,
            buyerName: `${input.buyer.firstName} ${input.buyer.lastName}`,
            buyerEmail,
            buyerPhone: input.buyer.phone,
            billingLine1: input.buyer.street,
            billingCity: input.buyer.city,
            billingPostcode: input.buyer.postcode.toUpperCase(),
            buyerCompany: input.company?.name ?? null,
            companyRole: input.company?.role ?? null,
            companySize: input.company?.size ?? null,
            providerId: s.organisation_id,
            courseId: l.courseId!,
            courseTitle: l.title!,
            cohortId: l.cohortId,
            dateSeen: l.cohortId ? seen.get(l.cohortId) ?? null : null,
            startsOn: l.startsOn,
            selfPaced: !l.cohortId, // a line is a date or the course's self-paced option (the quote's rule)
            quantity: l.quantity,
            unitPence: l.unitPence!,
            extrasPence: l.extrasPence,
            grossPence: l.totalPence!,
            discountPence: l.discountPence + l.saverPence + penniesOff[i],
            saverPence: l.saverPence,
            walletPence: walletOff[i],
            vatPence: l.vatPence,
            couponId: l.discountPence > 0 && coupon ? coupon.id : null,
            couponCode: l.discountPence > 0 && coupon ? coupon.code : null,
            packageName: l.packageName,
            packageIncludes: l.includes, // what its package included, as it was today (M4-51)
            method,
            status: 'pending',
            feeBps: feeFor(method, settings),
            commissionBps: s.commission_bps ?? fallbackCommission,
            sellerName: s.name,
            sellerVatNumber: s.vat_registered ? s.vat_number : null,
            sellerCity: s.city,
            providerTermsId: termsOf.get(s.organisation_id) ?? null,
          })
          .returning({ id: orders.id, ref: orders.ref })
        const mine = input.learners.filter((x) => x.line === i)
        // the first aid answer is kept only where it was asked (null otherwise: never a guess)
        const kept = await tx.insert(orderDelegates).values(mine.map((x) => ({ orderId: order.id, firstName: x.firstName, lastName: x.lastName, email: x.email, phone: x.phone, firstAid: l.firstAid ? x.firstAid ?? null : null }))).returning({ id: orderDelegates.id, email: orderDelegates.email })
        // first aid bought for each learner who needs it, at the provider's price today, each with its own reference
        if (l.firstAidPence && l.extrasPence > 0) {
          const needing = mine.filter((x) => x.firstAid === 'need')
          await tx.insert(orderExtras).values(needing.map((x, n) => ({ orderId: order.id, ref: `${order.ref}-FA${n + 1}`, kind: 'first_aid', name: FIRST_AID_NAME, pricePence: l.firstAidPence!, delegateId: kept.find((d) => d.email === x.email)?.id ?? null, place: n + 1 })))
        }
      }
      // the wallet credit used is taken now (W6), and given back if the payment fails or its hold runs out (M4-29, M4-31)
      if (walletPence > 0) await tx.insert(walletEntries).values({ userId: who.userId!, amountPence: -walletPence, kind: 'spend', paymentId: payment.id, note: `Booking ${ref}` })

      // 5. logged
      await logActivity(tx, {
        actorUserId: who.userId,
        actorIdentity: who.userId ? 'student' : 'system',
        action: 'checkout.started',
        targetType: 'payment',
        targetId: ref,
        metadata: { pounds: (q.totalPence / 100).toFixed(2), card: (charge / 100).toFixed(2), ...(walletPence ? { wallet: (walletPence / 100).toFixed(2) } : {}), ...(pennies ? { covered: (pennies / 100).toFixed(2) } : {}), lines: q.lines.length },
        ip: who.ip,
      })
      // nothing for the card to charge: booked now
      const paidNow = charge === 0 && (await markPaid(tx, payment.id, {}, who.userId))
      const [row] = await tx.execute<PaymentRow>(sql`select ${PAYMENT} from public.payments where id = ${payment.id}::uuid`)
      return { payment: row, paidNow }
    })
  } catch (e) {
    // the same key sent twice at the same moment: the other request saved it; answer with that one
    if ((e as { cause?: { code?: string; constraint_name?: string } })?.cause?.code === '23505' && /idempotency/.test(String((e as { cause?: { constraint_name?: string } }).cause?.constraint_name))) {
      const [same] = await db.execute<PaymentRow>(sql`select ${PAYMENT} from public.payments where idempotency_key = ${input.key}`)
      if (same) return resume(db, same, who.userId)
    }
    throw e
  }
  if (replaced) await cancelStripe(replaced.stripe_payment_intent_id)
  // booked at once (nothing to charge): its account, if made without signing in, and its emails (after.mts)
  if (result.paidNow) await afterPayment(db, result.payment.id)
  if (result.paidNow || result.payment.amount_pence === 0) return answer(result.payment, null)
  return answer(result.payment, await stripeOrSay(db, result.payment, who.userId))
}

// the attempt's payment as it is now: paid (the confirmation), still held (Stripe's payment for it), or ended (start again)
async function resume(db: typeof Db, p: PaymentRow, userId: string | null = null): Promise<StartResult> {
  if (p.status === 'paid') return answer(p, null)
  // PRECONDITION_FAILED: the browser drops this attempt's key, so its next Pay starts a new one. A booking cancelled after too many
  // refused cards (M4-29, paid.mts) says so, and that nothing was charged (QA 29-1); any other ended attempt says it has ended.
  if (p.status !== 'pending' || !p.held) {
    const [declined] = p.status === 'cancelled'
      ? await db.execute(sql`select 1 from public.activity_log where target_type = 'payment' and target_id = ${p.ref} and action = 'checkout.cancelled_after_declines' limit 1`)
      : []
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: declined ? TOO_MANY_DECLINES : 'This payment attempt has ended. Your basket is as it was: press Pay to start again.' })
  }
  return answer(p, p.amount_pence > 0 ? await stripeOrSay(db, p, userId) : null)
}
// the same words as the checkout's own (apps/web/data/checkout.js payment.tooManyDeclines), for when Stripe tells the page first
const TOO_MANY_DECLINES = 'Too many cards were declined for this booking, so it was cancelled. Nothing has been charged. Check your card details, then press Pay to try again.'

// how a line was paid, from what it still cost after its discounts (`owes`) and the wallet credit put on it (QA 5 Dec): nothing →
// free (no card fee), all of it from the wallet → wallet, otherwise the card
// (Klarna's lines are 'bnpl', with its own fee: admin/money.mts feeFor)
export const lineMethod = (owes: number, wallet: number, klarna = false): 'free' | 'wallet' | 'card' | 'bnpl' => (owes === 0 ? 'free' : owes === wallet ? 'wallet' : klarna ? 'bnpl' : 'card')

// one learner per place on each line, each with their own email on that date (the checkout's own rules, M4-24)
/** Each learner on a line that asks the SIA first aid question has answered it (`asks[i]`: the quote's `firstAid` for line i).
 *  The checkout asks it in each learner's block; this refuses a booking sent without the answers. */
export function checkFirstAid(input: Pick<StartInput, 'learners'>, asks: boolean[]) {
  const missing = input.learners.find((x) => asks[x.line] && !x.firstAid)
  if (missing) throw fieldError('learners', `Answer the first aid question for ${missing.firstName} ${missing.lastName}: do they have a valid Emergency First Aid at Work certificate, or need one?`)
}

export function checkLearners(input: Pick<StartInput, 'lines' | 'learners'>) {
  input.lines.forEach((l, i) => {
    const mine = input.learners.filter((x) => x.line === i)
    if (mine.length !== l.quantity) throw fieldError('learners', `Enter one learner for each place: ${l.quantity} ${l.quantity === 1 ? 'place needs' : 'places need'} ${l.quantity} ${l.quantity === 1 ? 'learner' : 'learners'}.`)
  })
  // one person once per DATE (QA 26-2): a date can be in the basket twice (two of its packages), so the learners are counted by the
  // date (or the self-paced course), never by the basket line
  const seen = new Map<string, Set<string>>()
  for (const x of input.learners) {
    const l = input.lines[x.line]
    if (!l) continue
    const on = l.cohortId ? `date:${l.cohortId}` : `course:${l.courseId}`
    const emails = seen.get(on) ?? new Set<string>()
    if (emails.has(x.email)) throw fieldError('learners', 'Each place on a date needs a different person: two learners have the same email.')
    seen.set(on, emails.add(x.email))
  }
  if (input.learners.some((x) => x.line >= input.lines.length)) throw fieldError('learners', 'A learner is for a course that isn’t in this booking.')
}

export type { QuoteLine }
