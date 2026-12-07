import { createHash, timingSafeEqual } from 'node:crypto'

import type { Request, Response } from 'express'
import type Stripe from 'stripe'

import { sql, walletEntries } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import { db } from '../../lib/db.mjs'
import { stripe } from '../../lib/stripe.mjs'

// Bookings whose 15-minute hold ran out unpaid (M4-31; the brief's rules 11 and 12, plan W6). Their places are already free: every
// count of a date's places leaves out a hold that has ended (lib/bookings.mts), so nothing here has to run on time. What this does
// is end them properly, so nothing is left half-open:
//   - the booking and its courses are marked failed (never paid), and logged checkout.hold_ended (routine: abandoned checkouts are
//     everyday);
//   - any wallet credit it took is given back (W6);
//   - its Stripe payment is cancelled first, so no money can arrive for it later.
// Three ways in:
//   1. a daily job (Vercel Cron, GET /api/cron/tidy-holds with the CRON_SECRET; Vercel runs it on Production only, once a day on
//      the Hobby plan) ends bookings whose hold ended over an hour ago: the hour lets a slow bank check (3-D Secure) that started
//      inside the hold still finish, and be booked or refunded by the late-payment rule (paid.mts, M15). On dev and Preview it is
//      run by hand: pnpm --filter @readtraining/api tidy:holds [--confirm];
//   2. Stripe's payment_intent.canceled (paid.mts paymentCanceled): a payment cancelled in Stripe ends its booking the same way;
//   3. a signed-in learner starting a checkout: their own ended bookings give their wallet credit back first, so the balance they
//      spend is right (start.mts).
// A booking ended here and then paid anyway (only possible before its Stripe payment was cancelled) is handled by paid.mts: booked if
// its places are still free, refunded in full if not or if its wallet credit was given back. No email: nobody paid.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
/** How long after a hold ends before the daily job ends its booking (a slow bank check still finishes inside it). */
export const GRACE_MINUTES = 60
/** At most this many bookings a run, one at a time (what is left is the next run's). */
export const TIDY_LIMIT = 100

// ---- the decision (pure: holds.test.mts) -------------------------------------------------------------------------------------------
/** What an ended booking's Stripe payment, as Stripe has it now, means for ending it. */
export function afterHold(intentStatus: Stripe.PaymentIntent.Status | null): 'end' | 'cancel_then_end' | 'leave' {
  if (!intentStatus || intentStatus === 'canceled') return 'end' // no Stripe payment was made, or it is already cancelled
  // paid, or being paid (a bank transfer clearing, a payment waiting to be captured): the webhook decides (paid.mts)
  if (intentStatus === 'succeeded' || intentStatus === 'processing' || intentStatus === 'requires_capture') return 'leave'
  return 'cancel_then_end' // still waiting for a card: cancelled first, so nothing can be taken later
}

/** The Authorization header Vercel Cron sends ("Bearer <CRON_SECRET>"), compared in constant time. */
export function cronAllowed(header: string | undefined, secret: string): boolean {
  const hash = (v: string) => createHash('sha256').update(v).digest()
  return Boolean(secret) && timingSafeEqual(hash(header ?? ''), hash(`Bearer ${secret}`))
}

// ---- ending one booking ---------------------------------------------------------------------------------------------------------
/** A booking's wallet credit, given back once (wallet_entries: one return per payment). */
export async function giveWalletBack(tx: Tx, paymentId: string, note: string) {
  const [spent] = await tx.execute<{ user_id: string; amount: number }>(sql`select user_id, -amount_pence amount from public.wallet_entries where payment_id = ${paymentId}::uuid and kind = 'spend'`)
  if (spent) await tx.insert(walletEntries).values({ userId: spent.user_id, amountPence: spent.amount, kind: 'return', paymentId, note }).onConflictDoNothing()
}

/**
 * Ends a pending booking under its row lock: its hold ran out (`hold_ended`: failed, only once the hold has really ended) or its
 * Stripe payment was cancelled in Stripe while it was still held (`stripe_cancelled`: cancelled). Its courses fail, its wallet
 * credit comes back, it is logged. False when it isn't pending any more (paid, or ended already), so it is done once.
 */
export async function endBooking(tx: Tx, paymentId: string, how: 'hold_ended' | 'stripe_cancelled'): Promise<boolean> {
  const [p] = await tx.execute<{ ref: string; status: string; held: boolean }>(sql`
    select ref, status::text status, coalesce(hold_expires_at > now(), false) held from public.payments where id = ${paymentId}::uuid for update`)
  if (!p || p.status !== 'pending' || (how === 'hold_ended' && p.held)) return false
  // a failed booking keeps when its hold ended, as the record; a cancelled one has none (as when a learner replaces an attempt)
  await tx.execute(how === 'hold_ended'
    ? sql`update public.payments set status = 'failed', updated_at = now() where id = ${paymentId}::uuid`
    : sql`update public.payments set status = 'cancelled', hold_expires_at = null, updated_at = now() where id = ${paymentId}::uuid`)
  await tx.execute(sql`update public.orders set status = 'failed', updated_at = now() where payment_id = ${paymentId}::uuid and status = 'pending'`)
  await giveWalletBack(tx, paymentId, how === 'hold_ended' ? `Booking ${p.ref} not paid in time` : `Booking ${p.ref} cancelled`)
  await logActivity(tx, { actorUserId: null, actorIdentity: 'system', action: how === 'hold_ended' ? 'checkout.hold_ended' : 'checkout.stripe_cancelled', targetType: 'payment', targetId: p.ref, metadata: {} })
  return true
}

/** A signed-in learner's own bookings whose hold ended with wallet credit still on them: ended, so the credit is theirs again. */
export async function endOwnLapsed(conn: typeof db, userId: string) {
  const lapsed = await conn.execute<{ id: string }>(sql`
    select p.id from public.payments p
    where p.buyer_user_id = ${userId}::uuid and p.status = 'pending' and p.hold_expires_at <= now()
      and exists (select 1 from public.wallet_entries w where w.payment_id = p.id and w.kind = 'spend')`)
  for (const p of lapsed) await conn.transaction((tx) => endBooking(tx, p.id, 'hold_ended'))
}

// ---- the daily job ------------------------------------------------------------------------------------------------------------
export type Tidied = { ended: number; left: number; skipped: number; more: boolean }
type Lapsed = { id: string; ref: string; intent: string | null }

/** The bookings the job would end now: pending, their hold over for GRACE_MINUTES, oldest first. */
export const lapsedBookings = (conn: typeof db, limit = TIDY_LIMIT) => conn.execute<Lapsed>(sql`
  select id, ref, stripe_payment_intent_id intent from public.payments
  where status = 'pending' and hold_expires_at < now() - make_interval(mins => ${GRACE_MINUTES})
  order by hold_expires_at limit ${limit}`)

/**
 * Ends every booking whose hold ended over GRACE_MINUTES ago, up to TIDY_LIMIT, one at a time: its Stripe payment is looked at (and
 * cancelled when it still waits for a card) outside any transaction, then the booking is ended under its lock. Left for the webhook:
 * one Stripe has paid or is paying. Skipped until the next run: one Stripe couldn't be asked about.
 */
export async function tidyHolds(conn: typeof db = db): Promise<Tidied> {
  const lapsed = await lapsedBookings(conn, TIDY_LIMIT + 1)
  const out: Tidied = { ended: 0, left: 0, skipped: 0, more: lapsed.length > TIDY_LIMIT }
  for (const p of lapsed.slice(0, TIDY_LIMIT)) {
    let step: ReturnType<typeof afterHold>
    try {
      step = afterHold(p.intent ? (await stripeOf().paymentIntents.retrieve(p.intent)).status : null)
      if (step === 'cancel_then_end') await stripeOf().paymentIntents.cancel(p.intent!, { cancellation_reason: 'abandoned' }, { idempotencyKey: `hold-ended-${p.id}` })
    } catch (e) {
      // Stripe out of reach, or the payment changed under us (paid a moment ago): the next run, or the webhook, decides
      console.warn(`tidy-holds: ${p.ref}: ${(e as Stripe.errors.StripeError)?.code ?? (e as Error)?.message ?? 'error'}`)
      out.skipped++
      continue
    }
    if (step === 'leave') {
      out.left++
      continue
    }
    if (await conn.transaction((tx) => endBooking(tx, p.id, 'hold_ended'))) out.ended++
  }
  return out
}
const stripeOf = () => {
  if (!stripe) throw new Error('Stripe is not set up')
  return stripe
}

/** GET /api/cron/tidy-holds: Vercel Cron's daily call (vercel.json). Refused without the CRON_SECRET; off when none is set. */
export async function tidyHoldsCron(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-store')
  const secret = process.env.CRON_SECRET
  if (!secret) return void res.status(503).json({ error: 'Not set up.' })
  if (!cronAllowed(req.headers.authorization, secret)) return void res.status(401).json({ error: 'Not allowed.' })
  try {
    const done = await tidyHolds()
    console.log(`tidy-holds: ${done.ended} ended, ${done.left} left for the webhook, ${done.skipped} skipped${done.more ? ', more for the next run' : ''}`)
    res.json(done)
  } catch (e) {
    console.error(`tidy-holds: ${(e as Error)?.message ?? 'error'}`)
    res.status(500).json({ error: 'Could not tidy up.' })
  }
}
