import { createHash, timingSafeEqual } from 'node:crypto'

import type { Request, Response } from 'express'
import type Stripe from 'stripe'

import { sql } from '@readtraining/db'

import { db } from '../../lib/db.mjs'
import { stripe } from '../../lib/stripe.mjs'
import { afterPayment, catchUpAfterPayment } from './after.mjs'
import { endBooking, GRACE_MINUTES } from './holds.mjs'
import { paymentSucceeded } from './paid.mjs'

// The daily tidy-up of bookings whose hold ran out (M4-31): Vercel Cron calls GET /api/cron/tidy-holds with the CRON_SECRET (vercel.json;
// Production only, once a day on the Hobby plan); on dev and Preview it is run by hand (pnpm --filter @readtraining/api tidy:holds
// [--confirm]). It takes bookings still pending whose hold ended over GRACE_MINUTES ago (the hour lets a slow bank check that started
// inside the hold finish and reach the webhook) and asks Stripe about each one's payment, outside any transaction:
//   - still waiting for a card: cancelled in Stripe first, so no money can arrive later; then the booking ends (holds.mts endBooking);
//   - no Stripe payment, or already cancelled: the booking ends;
//   - PAID, though we never heard (QA 31-1: a payment event missed: a wrong signing secret for a while, an outage longer than Stripe's
//     three days of retries, a fault): the webhook's own late-payment rule settles it now (paid.mts paymentSucceeded, M15): booked if
//     its places are still free, refunded in full if not; logged checkout.paid_late or checkout.late_refunded, both Important, so the
//     team sees it. Money is never left taken with nothing booked;
//   - still being paid (a payment clearing): left for the next run.
// Stripe out of reach: skipped until the next run. At most TIDY_LIMIT a run, one at a time.

/** At most this many bookings a run, one at a time (what is left is the next run's). */
export const TIDY_LIMIT = 100

// ---- the decisions (pure: tidy.test.mts) -----------------------------------------------------------------------------------------
/** What an ended booking's Stripe payment, as Stripe has it now, means for it. `soon`: asked straight after its hold ended, before the
 *  grace hour (a learner's own booking, endOwnLapsed): one in the middle of a bank's check or Klarna (requires_action) is left
 *  alone then, as the grace hour leaves it, rather than cancelled under someone completing it. */
export function afterHold(intentStatus: Stripe.PaymentIntent.Status | null, { soon = false } = {}): 'end' | 'cancel_then_end' | 'settle' | 'leave' {
  if (!intentStatus || intentStatus === 'canceled') return 'end' // no Stripe payment was made, or it is already cancelled
  if (intentStatus === 'succeeded') return 'settle' // paid, and we never heard: the late-payment rule, now
  if (intentStatus === 'processing' || intentStatus === 'requires_capture') return 'leave' // still being paid
  if (soon && intentStatus === 'requires_action') return 'leave' // a bank's check or Klarna maybe still being completed
  return 'cancel_then_end' // still waiting for a card: cancelled first, so nothing can be taken later
}

/** The Authorization header Vercel Cron sends ("Bearer <CRON_SECRET>"), compared in constant time. */
export function cronAllowed(header: string | undefined, secret: string): boolean {
  const hash = (v: string) => createHash('sha256').update(v).digest()
  return Boolean(secret) && timingSafeEqual(hash(header ?? ''), hash(`Bearer ${secret}`))
}

// ---- the job ------------------------------------------------------------------------------------------------------------------
export type Tidied = { ended: number; settled: number; left: number; skipped: number; more: boolean }
export type Lapsed = { id: string; ref: string; intent: string | null }

/** The bookings the job would act on now: pending, their hold over for GRACE_MINUTES, oldest first. */
export const lapsedBookings = (conn: typeof db, limit = TIDY_LIMIT) => conn.execute<Lapsed>(sql`
  select id, ref, stripe_payment_intent_id intent from public.payments
  where status = 'pending' and hold_expires_at < now() - make_interval(mins => ${GRACE_MINUTES})
  order by hold_expires_at limit ${limit}`)

const stripeOf = () => {
  if (!stripe) throw new Error('Stripe is not set up')
  return stripe
}

/**
 * One booking whose hold ended over GRACE_MINUTES ago, settled now as Stripe has its payment (see above): ended (its Stripe payment
 * cancelled first when it still waits for a card), settled by the late-payment rule (paid at Stripe though we never heard), left
 * (still being paid), skipped (Stripe out of reach, or it couldn't be settled), or 'none' (no longer pending: something else ended or
 * paid it). The daily job runs it for each such booking, and on demand: Pay, for a booking holding the last use of the coupon it
 * needs, and the booking's own page before it says "not completed" (16 Dec 2026, F1 and F5), so none of them waits for the job.
 * Outside any transaction: it asks Stripe, then takes its own.
 */
export type LapsedOutcome = 'ended' | 'settled' | 'left' | 'skipped' | 'none'
export async function endLapsed(conn: typeof db, p: Lapsed, { soon = false } = {}): Promise<LapsedOutcome> {
  let step: ReturnType<typeof afterHold>
  let intent: Stripe.PaymentIntent | null = null
  try {
    intent = p.intent ? await stripeOf().paymentIntents.retrieve(p.intent) : null
    step = afterHold(intent?.status ?? null, { soon })
    if (step === 'cancel_then_end') await stripeOf().paymentIntents.cancel(p.intent!, { cancellation_reason: 'abandoned' }, { idempotencyKey: `hold-ended-${p.id}` })
  } catch (e) {
    // Stripe out of reach, or the payment changed under us (paid a moment ago): the next run, or the webhook, decides
    console.warn(`tidy-holds: ${p.ref}: ${(e as Stripe.errors.StripeError)?.code ?? (e as Error)?.message ?? 'error'}`)
    return 'skipped'
  }
  if (step === 'leave') return 'left'
  if (step === 'settle') {
    // the webhook's own step, as if Stripe's event had arrived now (its refund, when there is one, is made with Stripe's once-only key)
    try {
      const event = { id: `tidy_${p.id}`, object: 'event', type: 'payment_intent.succeeded', livemode: intent!.livemode, data: { object: intent! } } as unknown as Stripe.Event
      await conn.transaction((tx) => paymentSucceeded(tx, event))
      if (conn === db) await afterPayment(db, p.id) // booked or refunded: its account and emails (after.mts)
      console.warn(`tidy-holds: ${p.ref} was paid at Stripe but never recorded: settled by the late-payment rule`)
      return 'settled'
    } catch (e) {
      console.warn(`tidy-holds: ${p.ref}: could not settle: ${(e as Stripe.errors.StripeError)?.code ?? (e as Error)?.message ?? 'error'}`)
      return 'skipped'
    }
  }
  if (await conn.transaction((tx) => endBooking(tx, p.id, 'hold_ended'))) {
    if (conn === db) await afterPayment(db, p.id) // a card was refused before it ended: "your booking wasn't completed"
    return 'ended'
  }
  if (step === 'cancel_then_end') {
    // Stripe's cancel event (sent by the cancel above) reached the webhook first and ended it there (QA M4-49 C3): still ended
    const [now] = await conn.execute<{ status: string }>(sql`select status::text status from public.payments where id = ${p.id}::uuid`)
    if (now && now.status !== 'pending') return 'ended'
  }
  return 'none'
}

/**
 * A signed-in learner's own bookings whose hold has ended with wallet credit on them, settled now (F7, 16 Dec 2026): when they start a
 * new checkout (start.mts, before its locks) or open their wallet (me/wallet.mts), so the credit is theirs again at once instead of
 * after the grace hour. Each goes through endLapsed: its Stripe payment cancelled first, so the old money can't arrive and the credit
 * be spent twice; paid at Stripe, settled by the late-payment rule; still being paid (or a bank's check under way), kept with its
 * credit; Stripe out of reach, left as it is, never stopping the new checkout.
 */
export async function endOwnLapsed(conn: typeof db, userId: string) {
  const lapsed = await conn.execute<Lapsed>(sql`
    select p.id, p.ref, p.stripe_payment_intent_id intent from public.payments p
    where p.buyer_user_id = ${userId}::uuid and p.status = 'pending' and p.hold_expires_at <= now()
      and exists (select 1 from public.wallet_entries w where w.payment_id = p.id and w.kind = 'spend')`)
  for (const p of lapsed) await endLapsed(conn, p, { soon: true })
}

/** Acts on every booking whose hold ended over GRACE_MINUTES ago, up to TIDY_LIMIT, one at a time (see above). */
export async function tidyHolds(conn: typeof db = db): Promise<Tidied> {
  const lapsed = await lapsedBookings(conn, TIDY_LIMIT + 1)
  const out: Tidied = { ended: 0, settled: 0, left: 0, skipped: 0, more: lapsed.length > TIDY_LIMIT }
  for (const p of lapsed.slice(0, TIDY_LIMIT)) {
    const done = await endLapsed(conn, p)
    if (done !== 'none') out[done]++
  }
  return out
}

/** GET /api/cron/tidy-holds: Vercel Cron's daily call (vercel.json). Refused without the CRON_SECRET; off when none is set. */
export async function tidyHoldsCron(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-store')
  const secret = process.env.CRON_SECRET
  if (!secret) return void res.status(503).json({ error: 'Not set up.' })
  if (!cronAllowed(req.headers.authorization, secret)) return void res.status(401).json({ error: 'Not allowed.' })
  try {
    const done = await tidyHolds()
    // then any booking email or notice that couldn't be sent when its payment changed (the email service down at that moment)
    const checked = await catchUpAfterPayment(db)
    console.log(`tidy-holds: ${done.ended} ended, ${done.settled} paid at Stripe and settled, ${done.left} still being paid, ${done.skipped} skipped${done.more ? ', more for the next run' : ''}; ${checked} recent bookings' emails checked`)
    res.json({ ...done, checked })
  } catch (e) {
    console.error(`tidy-holds: ${(e as Error)?.message ?? 'error'}`)
    res.status(500).json({ error: 'Could not tidy up.' })
  }
}
