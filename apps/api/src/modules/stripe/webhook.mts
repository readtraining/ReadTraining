import type { Request, Response } from 'express'
import type Stripe from 'stripe'

import { stripeEvents } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import { clientIp } from '../../lib/clientIp.mjs'
import { db } from '../../lib/db.mjs'
import { stripe, stripeMode } from '../../lib/stripe.mjs'
import { afterPayment } from '../checkout/after.mjs'
import { afterRefund, refundEvent } from './refunds.mjs'
import { afterDisputeClosed, sendAdminAlerts } from '../admin/refundEmails.mjs'
import { afterStripeDispute } from '../admin/disputeEmails.mjs'
import { stripeDisputeClosed, stripeDisputeOpened, stripeDisputeUpdated, type StripeDispute } from '../admin/money.mjs'
import { paymentCanceled, paymentFailed, paymentSucceeded } from '../checkout/paid.mjs'

// Stripe's webhook (POST /api/stripe/webhook, mounted in index.mts outside tRPC): Stripe tells us what happened to a payment,
// a refund or a dispute by sending an event here. Anyone on the internet can reach the address, so an event counts only when
// Stripe's signature proves it came from Stripe:
//   - the signature is checked on the body exactly as it arrived (index.mts reads it raw; a parsed body never matches), with
//     Stripe's 5-minute tolerance, so an old event can't be replayed;
//   - a test event is refused on the live site and a live event everywhere else (the same rule as the key, lib/stripe.mts);
//   - each event is handled once: its id goes into stripe_events in the same transaction as its handling and its log entry,
//     so a repeat (Stripe sends again until it gets a 2xx, and may send one event twice) answers 200 and does nothing, and a
//     handling that fails undoes the record too, so Stripe's retry handles it properly.
// Refusals answer 400 (Stripe shows them as failed deliveries) and are logged on the server only, never with the body: an
// unsigned request is anyone's, so it never writes to the database. Emails a handler sends go after the commit (CLAUDE.md).
// Each environment has its own endpoint and secret (STRIPE_WEBHOOK_SECRET): `stripe listen` locally, the fixed branch domain
// for Preview, the live address for Production. Stripe's endpoint uses the API version the client is pinned to.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
type Handler = (tx: Tx, event: Stripe.Event) => Promise<void>

// What each kind of event does, added by the task that needs it (payments M4-28/29, refunds and disputes, payouts). An event of a
// kind with no handler yet is answered 200 and NOT recorded (QA, 7 Dec): recording it would mark it handled for good, so a payment
// event arriving before its handler is deployed would be lost; unrecorded, it is handled when Stripe sends it again (a resend from
// the dashboard, or a retry) once the handler exists. A 4xx would make Stripe send it again for three days, so it isn't used.
const HANDLERS: Partial<Record<Stripe.Event.Type, Handler>> = {
  // a booking's payment went through: paid (or, paid after its hold with its places gone, refunded: M15). M4-28, modules/checkout/paid.mts
  'payment_intent.succeeded': paymentSucceeded,
  // a card refused: logged with Stripe's reason; the booking stays open for another card, cancelled after too many (M4-29)
  'payment_intent.payment_failed': paymentFailed,
  // a booking's Stripe payment cancelled (in Stripe, or by the daily tidy-up): the booking ends, its wallet credit back (M4-31)
  'payment_intent.canceled': paymentCanceled,
  // a payment disputed with the buyer's bank (a chargeback): recorded on each of its orders and kept out of payouts; closed won or lost
  // (architecture review M3, admin/money.mts). Stripe's own refunds aren't matched yet (Milestone 5's automatic refunds, decided 15 Dec)
  'charge.dispute.created': (tx, event) => stripeDisputeOpened(tx, event.data.object as unknown as StripeDispute),
  'charge.dispute.closed': (tx, event) => stripeDisputeClosed(tx, event.data.object as unknown as StripeDispute),
  // a dispute's step, evidence date and fee as Stripe moves it on (M5-19): forward only, the fee from its full list of balance transactions
  'charge.dispute.updated': (tx, event) => stripeDisputeUpdated(tx, event.data.object as unknown as StripeDispute),
  'charge.dispute.funds_withdrawn': (tx, event) => stripeDisputeUpdated(tx, event.data.object as unknown as StripeDispute),
  'charge.dispute.funds_reinstated': (tx, event) => stripeDisputeUpdated(tx, event.data.object as unknown as StripeDispute),
  // a refund's progress at Stripe: ours moved forward only (refunded, or failed with Stripe's reason; the ledger never undone), the
  // checkout's late-payment refunds left alone, one made in Stripe's dashboard logged for our team to record (M5-16, stripe/refunds.mts).
  // Only the refund.* family: the older charge.refunded / charge.refund.updated say the same and stay switched off
  'refund.created': refundEvent,
  'refund.updated': refundEvent,
  'refund.failed': refundEvent,
}

const refuse = (res: Response, status: number, why: string) => {
  console.warn(`Stripe webhook refused (${status}): ${why}`)
  res.status(status).json({ error: why })
}

export async function stripeWebhook(req: Request, res: Response) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim()
  // not set up here: 503, so Stripe keeps the event and tries again later
  if (!stripe || !secret?.startsWith('whsec_')) return refuse(res, 503, 'Stripe webhooks aren’t set up on this copy.')

  const signature = req.headers['stripe-signature']
  if (typeof signature !== 'string' || !signature) return refuse(res, 400, 'Missing Stripe signature.')
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return refuse(res, 400, 'Expected the raw JSON body.')

  let event: Stripe.Event
  try {
    event = stripe.webhooks.constructEvent(req.body, signature, secret)
  } catch {
    return refuse(res, 400, 'Bad Stripe signature.')
  }

  if (event.livemode !== (stripeMode === 'live')) {
    return refuse(res, 400, `A ${event.livemode ? 'live' : 'test'} event can’t be used on this copy (${stripeMode} mode): ${event.id}`)
  }

  // no handler for this kind yet: nothing recorded, nothing done (see HANDLERS)
  const handler = HANDLERS[event.type]
  if (!handler) {
    console.info(`Stripe webhook: ${event.id} (${event.type}) has no handler yet: not recorded`)
    return void res.status(200).json({ received: true, handled: false })
  }

  try {
    const fresh = await db.transaction(async (tx) => {
      const [added] = await tx.insert(stripeEvents).values({ id: event.id, type: event.type }).onConflictDoNothing().returning({ id: stripeEvents.id })
      if (!added) return false
      await handler(tx, event)
      await logActivity(tx, {
        actorUserId: null,
        actorIdentity: 'system',
        action: 'stripe.event_received',
        targetType: 'stripe_event',
        targetId: event.id,
        metadata: { type: event.type },
        ip: clientIp(req),
      })
      return true
    })
    if (!fresh) console.info(`Stripe webhook: ${event.id} (${event.type}) already handled`)
    // after the commit: what the booking's new state calls for (its account and emails: checkout/after.mts), before answering, so
    // it runs to the end on Vercel; it never throws, and each email goes once even when Stripe sends the event again
    if (fresh && event.type.startsWith('payment_intent.')) {
      const paymentId = (event.data.object as Stripe.PaymentIntent).metadata?.payment_id
      if (paymentId && /^[0-9a-f-]{36}$/i.test(paymentId)) await afterPayment(db, paymentId)
      // a late or stray payment's refund Stripe refused at once (OR-4): the refunds admins, once
      if (event.type === 'payment_intent.succeeded') await sendAdminAlerts(db, { days: 1 })
    }
    // a lost dispute that settled refunds waiting on its order (P3F-1): their emails
    if (fresh && event.type === 'charge.dispute.closed') await afterDisputeClosed(db, (event.data.object as { id: string }).id)
    // the dispute emails its rows' state calls for (M5-20: opened while open, closed once per outcome), whichever event came first
    if (fresh && event.type.startsWith('charge.dispute.')) await afterStripeDispute(db, (event.data.object as { id: string }).id)
    // a refund that has just failed: the admins who handle refunds are emailed, once (M5-17 adds the customer's emails here)
    if (fresh && event.type.startsWith('refund.')) await afterRefund(db, event.data.object as Stripe.Refund)
    res.status(200).json({ received: true })
  } catch (error) {
    // 500: nothing was kept, so Stripe sends it again. The deepest cause (for a failed query: the database's own code and
    // message, never the query or its values), as index.mts logs tRPC's errors.
    let root: unknown = error
    while (root instanceof Error && root.cause instanceof Error) root = root.cause
    const e = root as Error & { code?: string }
    console.error(`Stripe webhook ${event.id} (${event.type}): ${e.code ?? e.name}: ${String(e.message).split('\n')[0]}`)
    res.status(500).json({ error: 'Could not handle the event.' })
  }
}
