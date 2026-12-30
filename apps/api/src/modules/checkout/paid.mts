import type Stripe from 'stripe'

import { sql } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import { DATE_FROM, DATE_STATE, dateProblem, dateUnchanged, learnerOnDate, placesBookedOn, type DateSeen, type DateState } from '../../lib/bookings.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { addNotice, providerRecipients } from '../../lib/notifications.mjs'
import { requireStripe, stripeMode } from '../../lib/stripe.mjs'
import { createStripeRefund, outcomeOf } from '../../lib/stripeRefund.mjs'
import { lateRefundFailed } from '../stripe/refunds.mjs'
import { ukToday } from '../provider/courses.mjs'
import { endBooking, giveWalletBack } from './holds.mjs'
import { declinesSince, isLink } from './linkRules.mjs'
import { markPaid } from './start.mjs'

// What Stripe tells us about a booking's payment, handled in the webhook's own transaction (modules/stripe/webhook.mts records each
// event once, with this). The payment is found by the id we put on Stripe's payment (metadata.payment_id, M4-26); anything else on
// the same Stripe account is left alone. The decisions are small pure functions (paid.test.mts), the database work around them.
//
// payment_intent.succeeded (M4-28; the brief's rule 8: an order is paid only then, never from the browser):
//   - what Stripe took must be what we asked for (amount, pounds, test or live, the booking's own Stripe payment). Money that doesn't
//     match is given back in full at once and logged for our team (QA 28-1): another Stripe payment claiming the booking is refunded
//     and the booking left as it is; the booking's own payment for the wrong amount is refunded and the booking ends with it;
//   - paid within its 15-minute hold: markPaid (start.mts: the payment and its orders paid, their ledger lines, the coupon counted
//     once where it took something off, the wallet spend kept, logged). Stripe sending it again changes nothing;
//   - paid AFTER its hold ran out (plan M15): the dates are locked and their places counted again; still free, it is booked; taken by
//     someone else meanwhile, or the date can't be sold any more, it is refunded in full at once (Read Training bears Stripe's fee, as
//     nothing is booked); a booking that was cancelled (replaced by the learner, or after too many declined cards) or whose wallet
//     credit was given back is always refunded, so nobody is charged for something that isn't booked.
//   A refund is made inside the transaction with Stripe's once-only key: if Stripe can't be reached everything is undone and Stripe
//   sends the event again, so a refund is never recorded that didn't happen. (The "we've refunded you" email is M4-40.)
//
// payment_intent.payment_failed (M4-29): a card refused. Nothing is booked and the booking stays pending, its places held, so the
// learner can try again on the same payment within the hold (the brief's rule 12: once the hold ends its places free themselves).
// The reason Stripe gives is logged for our team. After MAX_DECLINES refused cards on one booking it is cancelled: its places freed
// at once and Stripe's payment cancelled, so a card-testing script can't keep trying cards on it; a fresh Pay goes back through the
// bot check and the payment-start limit (Stripe's card-testing advice: a CAPTCHA and rate limits on every way to a payment).
//
// payment_intent.canceled (M4-31): a booking still pending whose Stripe payment was cancelled (in Stripe's dashboard, or by our own
// daily tidy-up a moment before it ends the booking itself) ends: cancelled while its hold was running, failed once it had ended
// (holds.mts endBooking). One already ended (replaced, cancelled after declines, tidied up) is left as it is.

type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]
type Paying = { id: string; ref: string; status: string; amount_pence: number; held: boolean; intent: string | null; livemode: boolean | null }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Refused cards on one booking before it is cancelled (card testing: Stripe's advice and the schemes' retry rules). */
export const MAX_DECLINES = 5

// what Stripe tells us is logged as the system's doing, never as the account the booking is in: a guest may have booked with that
// account's email (M4-55), and the owner didn't do it (QA 55-2)
const SYSTEM = { actorUserId: null, actorIdentity: 'system' as const }
const pounds = (pence: number) => (pence / 100).toFixed(2)

// ---- the decisions (pure: paid.test.mts) -------------------------------------------------------------------------------------------
type Booking = { status: string; held: boolean; intent: string | null; amountPence: number }
type Taken = { id: string; amountReceived: number; currency: string; livemode: boolean }

/** Does the money Stripe took match the booking: its own Stripe payment, the amount, pounds, and test or live as this copy is? */
export function matchOf(b: Booking, t: Taken, live: boolean): 'ok' | 'other_payment' | 'wrong_amount' {
  if (b.intent && b.intent !== t.id) return 'other_payment'
  if (t.amountReceived !== b.amountPence || t.currency !== 'gbp' || t.livemode !== live) return 'wrong_amount'
  return 'ok'
}

export type SucceededVerdict =
  | { do: 'nothing' } // handled already
  | { do: 'pay' } // within its hold
  | { do: 'check_places' } // late: booked if its places are still free, refunded otherwise
  | { do: 'refund'; why: 'other_payment' | 'wrong_amount' | 'cancelled' | 'wallet_returned' }

/** What a successful payment means for its booking, before any place is counted. */
export function onSucceeded(b: Booking, match: ReturnType<typeof matchOf>, walletReturned: boolean): SucceededVerdict {
  if (match === 'other_payment') return { do: 'refund', why: 'other_payment' } // even for a booking already paid: it's extra money
  if (b.status === 'paid' || b.status === 'refunded') return { do: 'nothing' }
  if (match === 'wrong_amount') return { do: 'refund', why: 'wrong_amount' }
  if (b.status === 'pending' && b.held) return { do: 'pay' }
  if (b.status === 'cancelled') return { do: 'refund', why: 'cancelled' } // replaced, or after too many declined cards
  if (walletReturned) return { do: 'refund', why: 'wallet_returned' }
  return { do: 'check_places' }
}

/** After a refused card: what the booking's declines so far (this one included) mean. */
export const onDeclined = (declines: number): 'retry' | 'cancel' => (declines >= MAX_DECLINES ? 'cancel' : 'retry')

// ---- payment_intent.succeeded ----------------------------------------------------------------------------------------------------
const PAYING = sql`id, ref, status::text status, amount_pence, coalesce(hold_expires_at > now(), false) held, stripe_payment_intent_id intent, livemode`
const lockPaying = async (tx: Tx, intent: Stripe.PaymentIntent): Promise<Paying | null> => {
  const paymentId = intent.metadata?.payment_id
  if (!paymentId || !UUID.test(paymentId)) return null // not a booking of ours
  const [p] = await tx.execute<Paying>(sql`select ${PAYING} from public.payments where id = ${paymentId}::uuid for update`)
  return p ?? null
}
const booking = (p: Paying): Booking => ({ status: p.status, held: p.held, intent: p.intent, amountPence: p.amount_pence })

export async function paymentSucceeded(tx: Tx, event: Stripe.Event): Promise<void> {
  const intent = event.data.object as Stripe.PaymentIntent
  const p = await lockPaying(tx, intent)
  if (!p) return
  const match = matchOf(booking(p), { id: intent.id, amountReceived: intent.amount_received, currency: intent.currency, livemode: intent.livemode }, stripeMode === 'live')
  const [returned] = await tx.execute(sql`select 1 from public.wallet_entries where payment_id = ${p.id}::uuid and kind = 'return' limit 1`)
  const verdict = onSucceeded(booking(p), match, Boolean(returned))
  const chargeId = typeof intent.latest_charge === 'string' ? intent.latest_charge : intent.latest_charge?.id ?? null

  if (verdict.do === 'nothing') return
  if (verdict.do === 'pay') {
    // a date cancelled since Pay (M5-41: a cancel refuses while a checkout is held, so this is a safety net): refunded in full, never booked
    const [gone] = await tx.execute(sql`select 1 from public.orders o join public.cohorts k on k.id = o.cohort_id where o.payment_id = ${p.id}::uuid and k.cancelled_at is not null limit 1`)
    if (gone) return refundBooking(tx, p, intent, 'places_gone')
    return void (await markPaid(tx, p.id, { chargeId }))
  }
  if (verdict.do === 'refund') {
    // another Stripe payment claiming the booking: that money is given back; the booking itself is left as it is
    if (verdict.why === 'other_payment') return refundStray(tx, p, intent)
    return refundBooking(tx, p, intent, verdict.why)
  }

  // late (M15): its dates, locked in one order (as the checkout locks them), and their places counted again
  const orders = await tx.execute<{ id: string; cohort_id: string | null; course_id: number; starts_on: string | null; quantity: number }>(sql`
    select id, cohort_id, course_id, starts_on, quantity from public.orders where payment_id = ${p.id}::uuid`)
  // a dated order whose date let go of it after its hold ended (the date deleted or moved, lib/bookings.mts unlinkDeadOrders) has
  // nothing left to book; a self-paced one (no date at all) needs its course still on sale that way (code review, 8 Dec)
  if (orders.some((o) => !o.cohort_id && o.starts_on)) return refundBooking(tx, p, intent, 'places_gone')
  const selfPaced = [...new Set(orders.flatMap((o) => (!o.cohort_id ? [o.course_id] : [])))].sort((a, b) => a - b)
  if (selfPaced.length) {
    const ids = sql.join(selfPaced.map((id) => sql`${id}`), sql`, `)
    await tx.execute(sql`select 1 from public.courses where id in (${ids}) order by id for share`)
    const [open] = await tx.execute<{ n: number }>(sql`
      select count(*)::int n from public.courses c join public.organisations g on g.id = c.organisation_id
      where c.id in (${ids}) and c.status = 'live' and g.status = 'active' and 'self-paced' = any(c.methods) and not ('self-paced' = any(c.closed_methods))`)
    if (open.n !== selfPaced.length) return refundBooking(tx, p, intent, 'places_gone')
  }
  const dates = [...new Set(orders.flatMap((o) => (o.cohort_id ? [o.cohort_id] : [])))].sort()
  if (dates.length) {
    const ids = sql.join(dates.map((id) => sql`${id}::uuid`), sql`, `)
    await tx.execute(sql`select 1 from public.cohorts where id in (${ids}) order by id for update`)
    const states = new Map((await tx.execute<DateState>(sql`select ${DATE_STATE} from ${DATE_FROM} where k.id in (${ids})`)).map((d) => [d.id, d]))
    const taken = await placesBookedOn(tx, dates) // its own orders don't count: their hold has ended
    const today = ukToday()
    for (const id of dates) {
      const d = states.get(id)
      const wanted = orders.filter((o) => o.cohort_id === id).reduce((n, o) => n + o.quantity, 0)
      // a date under way still takes a payment made before it began; one finished, cancelled or no longer on sale doesn't
      if (!d || dateProblem(d, today, { startedOk: true }) || d.capacity - (taken.get(id) ?? 0) < wanted) return refundBooking(tx, p, intent, 'places_gone')
    }
    // the days, times and venue the buyer saw at Pay (F2, 16 Dec 2026): once its hold ended the provider may change them, and a late
    // payer is never booked onto ones they didn't agree to
    const details = await tx.execute<{ seen: DateSeen | null; sessions: DateSeen['sessions']; venue_id: string | null }>(sql`
      select o.date_seen seen, k.sessions, k.venue_id from public.orders o join public.cohorts k on k.id = o.cohort_id where o.payment_id = ${p.id}::uuid`)
    if (details.some((d) => !dateUnchanged(d.seen, { sessions: d.sessions, venueId: d.venue_id }))) return refundBooking(tx, p, intent, 'date_changed')
    // one person once per date, as Pay checks it (F3, 16 Dec 2026): a learner on it booked on the date meanwhile (by someone else, or
    // by the buyer again after walking away, possibly on another device) is never booked twice; read under the dates' locks
    const named = await tx.execute<{ cohort: string; email: string }>(sql`
      select o.cohort_id cohort, d.email from public.order_delegates d join public.orders o on o.id = d.order_id
      where o.payment_id = ${p.id}::uuid and o.cohort_id is not null`)
    if (await learnerOnDate(tx, named)) return refundBooking(tx, p, intent, 'learner_booked')
  }
  // still room: booked as it was asked for (its hold given back for the moment markPaid needs, then paid)
  await tx.execute(sql`update public.payments set status = 'pending', hold_expires_at = coalesce(hold_expires_at, now()), updated_at = now() where id = ${p.id}::uuid`)
  await tx.execute(sql`update public.orders set status = 'pending', updated_at = now() where payment_id = ${p.id}::uuid and status = 'failed'`)
  await markPaid(tx, p.id, { chargeId })
  await logActivity(tx, { ...SYSTEM, action: 'checkout.paid_late', targetType: 'payment', targetId: p.ref, metadata: { pounds: pounds(p.amount_pence) } })
}

// The booking's own payment, not bookable: given back in full (M15, or the wrong amount). Nothing was booked, so there is nothing in
// the ledger to undo; Stripe keeps its fee, Read Training's cost. Its orders end failed, its wallet credit (if any) is given back.
async function refundBooking(tx: Tx, p: Paying, intent: Stripe.PaymentIntent, why: 'wrong_amount' | 'cancelled' | 'wallet_returned' | 'places_gone' | 'learner_booked' | 'date_changed') {
  const refund = await createStripeRefund(requireStripe(), { intentId: intent.id, key: `late-refund-${p.id}`, metadata: { payment_id: p.id, ref: p.ref, why } })
  // Stripe refused it at once (OR-4): the payment is never marked refunded (no "we've refunded you" email); it ends failed, Important,
  // and our team pays it back another way from Admin › Refunds › Failed (the payment then becomes refunded)
  const failed = outcomeOf(refund).status === 'failed'
  await tx.execute(sql`update public.payments set status = ${failed ? 'failed' : 'refunded'}, hold_expires_at = null, updated_at = now() where id = ${p.id}::uuid`)
  await tx.execute(sql`update public.orders set status = 'failed', updated_at = now() where payment_id = ${p.id}::uuid and status in ('pending', 'failed')`)
  await giveWalletBack(tx, p.id, `Booking ${p.ref} refunded`)
  const action = why === 'wrong_amount' ? 'checkout.payment_mismatch' : 'checkout.late_refunded'
  await logActivity(tx, { ...SYSTEM, action, targetType: 'payment', targetId: p.ref, metadata: { pounds: pounds(intent.amount_received), ...(why === 'wrong_amount' ? { expected: pounds(p.amount_pence) } : {}), why, refund: refund.id } })
  if (failed) await lateRefundFailed(tx, refund)
}

// Money taken through ANOTHER Stripe payment than the booking's own (only tampering or a fault could make one): given back in full at
// once, the booking left as it is (its own payment books it), and logged for our team (QA 28-1).
async function refundStray(tx: Tx, p: Paying, intent: Stripe.PaymentIntent) {
  const refund = await createStripeRefund(requireStripe(), { intentId: intent.id, key: `stray-refund-${intent.id}`, metadata: { payment_id: p.id, ref: p.ref, why: 'other_payment' } })
  await logActivity(tx, { ...SYSTEM, action: 'checkout.payment_mismatch', targetType: 'payment', targetId: p.ref, metadata: { intent: intent.id, pounds: pounds(intent.amount_received), why: 'other_payment', refund: refund.id } })
  if (outcomeOf(refund).status === 'failed') await lateRefundFailed(tx, refund)
}

// ---- payment_intent.payment_failed (M4-29) ---------------------------------------------------------------------------------------
export async function paymentFailed(tx: Tx, event: Stripe.Event): Promise<void> {
  const intent = event.data.object as Stripe.PaymentIntent
  const p = await lockPaying(tx, intent)
  // only a booking still being paid, and only through its own Stripe payment (anything else: nothing to do)
  if (!p || p.status !== 'pending' || (p.intent && p.intent !== intent.id)) return
  const error = intent.last_payment_error
  // Stripe's reason, for our team ("card_declined: insufficient_funds"); never the card's details
  const reason = [error?.code, error?.decline_code].filter(Boolean).join(': ') || 'failed'
  // a payment link's refused card is Important (M5-38: someone the sender spoke to is trying to pay); a checkout's is routine
  const link = await isLink(tx, p.id)
  await logActivity(tx, { ...SYSTEM, action: link ? 'checkout.link_declined' : 'checkout.payment_failed', targetType: 'payment', targetId: p.ref, metadata: { reason, intent: intent.id, ...(error?.message ? { message: error.message.slice(0, 200) } : {}) } })
  // counted one way everywhere (linkRules.mts): since the link was last resent, which starts the count again
  const declines = await declinesSince(tx, p.ref)
  if (onDeclined(declines) === 'retry') return
  // too many refused cards: Stripe's payment cancelled (inside the transaction: if Stripe can't be reached nothing changes and Stripe
  // sends the event again), with a key for this Stripe payment, so a second round on a resent link's new payment isn't refused
  await requireStripe().paymentIntents.cancel(intent.id, { cancellation_reason: 'abandoned' }, { idempotencyKey: `declines-cancel-${intent.id}` })
  if (link) {
    // a payment link isn't cancelled (decision 3, 17 Dec 2026): it stops taking cards, its places stay held until its deadline, and
    // its sender is told (the provider's order roles by the bell; our team by email, after the commit: after.mts); a Resend opens a
    // fresh payment
    await logActivity(tx, { ...SYSTEM, action: 'checkout.link_stopped', targetType: 'payment', targetId: p.ref, metadata: { declines } })
    const [o] = await tx.execute<{ ref: string; provider_id: string; provider: string; channel: string }>(sql`
      select o.ref, o.provider_id, g.name provider, o.channel from public.orders o join public.organisations g on g.id = o.provider_id
      where o.payment_id = ${p.id}::uuid order by o.created_at limit 1`)
    // its own kind (QA P8-1, 22 Dec): the "new booking" bell, once the link is resent and paid, checks for a provider.booking bell
    // with this order's link, so a stopped bell of that kind would stop it ringing
    if (o?.channel === 'provider') {
      await addNotice(tx, await providerRecipients(tx, o.provider_id, 'provider.orders.create'), { kind: 'provider.link_stopped', title: `${o.provider}: the payment link for ${o.ref} stopped taking cards after ${declines} were declined. Check with the customer, then resend it.`, link: `/provider/orders/${o.ref}` })
    }
    return
  }
  await tx.execute(sql`update public.payments set status = 'cancelled', hold_expires_at = null, updated_at = now() where id = ${p.id}::uuid`)
  await tx.execute(sql`update public.orders set status = 'failed', updated_at = now() where payment_id = ${p.id}::uuid and status = 'pending'`)
  await giveWalletBack(tx, p.id, `Booking ${p.ref} cancelled`)
  await logActivity(tx, { ...SYSTEM, action: 'checkout.cancelled_after_declines', targetType: 'payment', targetId: p.ref, metadata: { declines } })
}

// ---- payment_intent.canceled (M4-31) -----------------------------------------------------------------------------------------------
export async function paymentCanceled(tx: Tx, event: Stripe.Event): Promise<void> {
  const intent = event.data.object as Stripe.PaymentIntent
  const p = await lockPaying(tx, intent)
  // only a booking still being paid, and only through its own Stripe payment
  if (!p || p.status !== 'pending' || (p.intent && p.intent !== intent.id)) return
  // a payment link within its hold isn't ended by its Stripe payment being cancelled (M5-38): we cancel it ourselves after five
  // refused cards and on Resend; only its deadline, or its sender's Cancel, ends it
  if (p.held && (await isLink(tx, p.id))) return
  await endBooking(tx, p.id, p.held ? 'stripe_cancelled' : 'hold_ended')
}
