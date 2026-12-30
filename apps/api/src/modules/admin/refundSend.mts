import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { sql } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { disputeOpenOn, openDisputeOf } from '../../lib/refundOpen.mjs'
import { recordedPart } from '../../lib/recordedParts.mjs'
import { unrecordedFrom } from '../../lib/unrecordedRefund.mjs'
import { requireStripe } from '../../lib/stripe.mjs'
import { errorKind } from '../../lib/stripeErrors.mjs'
import { createStripeRefund, findStripeRefund, outcomeOf, refundKey, type RefundApi } from '../../lib/stripeRefund.mjs'
import { adminProcedure, createTRPCRouter } from '../../trpc/trpc.mjs'
import { afterPayment } from '../checkout/after.mjs'
import { afterRefundChange } from './refundEmails.mjs'

// The money going back (M5-15b; plan D1, J1, R1, Q3). A refund our team approved saved how its money goes back, once (back_via,
// back_outside_pence): `none` was refunded at approval; `bank` waits for our team to mark the transfer paid; `stripe` is sent here,
// after the approval's commit, never inside it. Each send claims its row under its own lock (skipping one another run holds), checks it
// again, lets the lock go, then asks Stripe, looking first for a refund already made for it (a call that reached Stripe but wasn't
// saved), under our idempotency key; Stripe's answer is saved only while the row is still as it was claimed. Never: a row approved
// before refunds were automatic (back_via null, R1), a change to the payment's own status, or the ledger undone (it moved at approval;
// a refund that fails leaves Read Training owing the customer, which our team sees in Failed).

type Conn = typeof Db | Parameters<Parameters<typeof Db.transaction>[0]>[0]
const SYSTEM = { actorUserId: null, actorIdentity: 'system' as const, ip: null }
/** an automatic retry leaves the approval's own call this long first, so the two never race */
export const RETRY_AFTER_MINUTES = 10
const RETRY_LIMIT = 25

/** Stripe's answer on a refund row, saved only while the row is still as the caller found it (`expected`): a message from Stripe
 *  (stripe/refunds.mts), our own send, or another run may have moved it meanwhile. The ONE save of a Stripe outcome, used by sendRefund
 *  and the webhook. `at`: when it was refunded (the webhook's event time; our own send, now). True when it saved. */
export async function saveStripeOutcome(conn: Conn, refundId: string, expected: { status: string; stripeRefundId: string | null }, out: { status: 'refunded' | 'approved' | 'failed'; stripeId: string | null; reason: string | null; at?: number | null }) {
  const [done] = await conn.execute<{ id: string }>(sql`
    update public.refunds set status = ${out.status}, stripe_refund_id = coalesce(${out.stripeId}, stripe_refund_id), failure_reason = ${out.reason},
      refunded_at = ${out.status === 'refunded' ? (out.at ? sql`to_timestamp(${out.at})` : sql`now()`) : sql`refunded_at`}
    where id = ${refundId}::uuid and status = ${expected.status} and stripe_refund_id is not distinct from ${expected.stripeRefundId} returning id`)
  return Boolean(done)
}

/** The latest Stripe server error (5xx) on a refund since it last failed: the next attempt's key is named by it (lib/stripeRefund.mts
 *  refundKey). One SQL piece, read by the send and by the webhook (stripe/refunds.mts), so both work the key out the same way. */
export const SERVER_LOG = sql.raw(`(select max(s.id)::text from public.activity_log s where s.action = 'refund.not_sent' and s.metadata->>'server' = 'true'
  and s.metadata->>'refund' = r.id::text and s.id > coalesce((select max(f.id) from public.activity_log f where f.action = 'refund.failed' and f.metadata->>'refund' = r.id::text), 0))`)

type Claimed = { id: string; status: string; kind: string; amount: number; stripe_refund_id: string | null; ref: string; provider_id: string; intent: string | null; refusal_log: string | null; server_log: string | null; unrecorded: string | null }
export type SendResult = { status: 'refunded' | 'approved' | 'failed' | 'skipped'; reason: string | null }

/** Sends one approved refund's card part to Stripe (`again`: our team's Try again, which may also take a failed row). `wait`: an
 *  approval's own send (and Try again) waits briefly for the row, which the approving transaction of a second admin may still hold,
 *  instead of skipping it till the night (OR-6); the nightly retry skips a row another run holds. */
export async function sendRefund(conn: Conn, refundId: string, o: { api?: RefundApi; again?: boolean; by?: string | null; wait?: boolean } = {}): Promise<SendResult> {
  let row: (Claimed & { back_via: string | null; dispute: string | null }) | null
  try {
    row = await conn.transaction(async (tx): Promise<(Claimed & { back_via: string | null; dispute: string | null }) | null> => {
      if (o.wait) await tx.execute(sql`set local lock_timeout = '5s'`)
      const [r] = await tx.execute<Claimed & { back_via: string | null; dispute: string | null; part: boolean }>(sql`
        select r.id, r.status::text status, r.kind, r.back_via, r.back_outside_pence amount, r.stripe_refund_id, o.ref, o.provider_id, p.stripe_payment_intent_id intent,
          -- the log line of the latest refusal (refund.failed), which names a Try again's key after a refusal with no Stripe refund (Z1)
          (select max(l.id)::text from public.activity_log l where l.action = 'refund.failed' and l.metadata->>'refund' = r.id::text) refusal_log,
          ${SERVER_LOG} server_log,
          -- a dispute open on the order, by hand or from Stripe (J1)
          ${openDisputeOf('r.order_id')} dispute,
          -- a refund made in Stripe's dashboard on this payment, not recorded yet (S2): its Stripe id, or null
          (select ur.target_id from ${unrecordedFrom('ur')} and ur.metadata->>'payment' = p.ref order by ur.id limit 1) unrecorded,
          -- a second or later part of a recorded Stripe dashboard refund (M1): its money moved in that one refund, so never sent itself
          ${recordedPart('r')} part
        from public.refunds r join public.orders o on o.id = r.order_id left join public.payments p on p.id = o.payment_id
        where r.id = ${refundId}::uuid for update of r ${o.wait ? sql`` : sql`skip locked`}`)
      if (!r || r.back_via !== 'stripe' || !(r.amount > 0)) return null
      const sendable = (r.status === 'approved' && !r.stripe_refund_id && !r.part) || (o.again === true && r.status === 'failed')
      // going to call Stripe (nothing below holds it back: a dispute, a dashboard refund not recorded, no Stripe payment): marked, in this
      // same claim, so a refund on its way to Stripe can't be matched to a dashboard refund meanwhile (C6's safeguard; a held attempt never
      // marks it, the system check's refinement)
      if (sendable && !r.dispute && !r.unrecorded && r.intent) await tx.execute(sql`update public.refunds set send_started_at = now() where id = ${r.id}::uuid`)
      return sendable ? r : null
    })
  } catch (e) {
    // still held after the wait: left for Try again or the night (lock_not_available)
    if ((e as { code?: string; cause?: { code?: string } })?.code === '55P03' || (e as { cause?: { code?: string } })?.cause?.code === '55P03') return { status: 'skipped', reason: null }
    throw e
  }
  if (!row) return { status: 'skipped', reason: null }
  // J1: while a dispute is open on the order the bank may give the money back, so nothing is sent (it stays approved, and a lost
  // dispute settles it: money.mts settleByDispute); noted once per dispute, not every night
  if (row.dispute) {
    const [noted] = await conn.execute(sql`select 1 from public.activity_log where action = 'refund.not_sent' and metadata->>'refund' = ${row.id} and metadata->>'dispute' = ${row.dispute} limit 1`)
    if (!noted) await logActivity(conn, { ...SYSTEM, organisationId: row.provider_id, action: 'refund.not_sent', targetType: 'order', targetId: row.ref, metadata: { refund: row.id, pounds: (row.amount / 100).toFixed(2), reason: 'dispute_open', dispute: row.dispute } })
    return { status: 'approved', reason: 'dispute_open' }
  }
  // S2, the backstop: a refund made in Stripe's dashboard on this payment arrived after our approval and isn't recorded yet. Stripe still
  // holds what is left, so sending now could refund the same money twice: it stays approved until our team records it (Made in Stripe),
  // noted once per Stripe refund; the nightly retry sends it after that
  if (row.unrecorded) {
    const [noted] = await conn.execute(sql`select 1 from public.activity_log where action = 'refund.not_sent' and metadata->>'refund' = ${row.id} and metadata->>'stripe' = ${row.unrecorded} limit 1`)
    if (!noted) await logActivity(conn, { ...SYSTEM, organisationId: row.provider_id, action: 'refund.not_sent', targetType: 'order', targetId: row.ref, metadata: { refund: row.id, pounds: (row.amount / 100).toFixed(2), reason: 'unrecorded', stripe: row.unrecorded } })
    return { status: 'approved', reason: 'unrecorded' }
  }
  const log = (action: string, metadata: Record<string, unknown>) =>
    logActivity(conn, { ...SYSTEM, ...(o.by ? { actorUserId: o.by, actorIdentity: 'admin' as const } : {}), organisationId: row.provider_id, action, targetType: 'order', targetId: row.ref, metadata: { refund: row.id, pounds: (row.amount / 100).toFixed(2), ...metadata } })
  // what Stripe said, saved only while the row is still as it was claimed (a message from Stripe, or another run, may have moved it)
  const save = (status: 'refunded' | 'approved' | 'failed', stripeId: string | null, reason: string | null) =>
    saveStripeOutcome(conn, row.id, { status: row.status, stripeRefundId: row.stripe_refund_id }, { status, stripeId, reason })
  if (!row.intent) {
    await save('failed', null, 'no_stripe_payment')
    await log('refund.failed', { reason: 'no_stripe_payment' })
    return { status: 'failed', reason: 'no_stripe_payment' }
  }
  let api: RefundApi
  try {
    api = o.api ?? requireStripe()
  } catch (e) {
    await log('refund.not_sent', { reason: (e as Error).message.slice(0, 200) })
    return { status: 'approved', reason: 'stripe_off' }
  }
  try {
    const found = await findStripeRefund(api, row.intent, row.id)
    const refund = found ?? (await createStripeRefund(api, {
      intentId: row.intent,
      amountPence: row.amount,
      key: refundKey(row.id, { stripeRefundId: row.stripe_refund_id, failed: row.status === 'failed', refusalLogId: row.refusal_log, serverErrorLogId: row.server_log }),
      metadata: { refund_id: row.id, order_ref: row.ref, kind: row.kind },
    }))
    const out = outcomeOf(refund)
    if (await save(out.status, refund.id, out.reason)) await log(out.status === 'failed' ? 'refund.failed' : 'refund.sent', { stripe: refund.id, stripeStatus: refund.status, ...(out.reason ? { reason: out.reason } : {}), ...(found ? { found: true } : {}) })
    return { status: out.status, reason: out.reason }
  } catch (e) {
    const k = errorKind(e)
    // Stripe couldn't be reached, or our key can't refund yet: the row waits for the next try, and our team sees why in the log
    if (k.kind === 'later') {
      // a Stripe server error is its own line, which names the next attempt's key (Stripe keeps that error for this key for a day)
      await log('refund.not_sent', { reason: k.reason, ...(k.server ? { server: true } : {}) })
      return { status: 'approved', reason: k.reason }
    }
    // Stripe refused this refund (already refunded, disputed…): trying again won't change it
    await save('failed', null, k.reason)
    await log('refund.failed', { reason: k.reason })
    return { status: 'failed', reason: k.reason }
  }
}

/** The refunds the daily job sends again: approved to go back through Stripe, never sent (no Stripe refund saved), approved over
 *  RETRY_AFTER_MINUTES ago; oldest first. Never one approved before refunds were automatic (back_via null, R1), nor a failed one
 *  (only our team's Try again takes those). */
export async function refundsToRetry(conn: Conn, limit = RETRY_LIMIT) {
  return conn.execute<{ id: string; ref: string; pounds: string }>(sql`
    select r.id, o.ref, to_char(r.back_outside_pence / 100.0, 'FM999999990.00') pounds from public.refunds r join public.orders o on o.id = r.order_id
    where r.status = 'approved' and r.back_via = 'stripe' and r.stripe_refund_id is null and r.decided_at < now() - make_interval(mins => ${RETRY_AFTER_MINUTES})
      and not ${recordedPart('r')}
    order by r.decided_at, r.id limit ${limit}`)
}

/** The daily step: each waiting refund sent once more, until `until`. */
export async function retryRefunds(conn: typeof Db, until: Date, api?: RefundApi) {
  const counts = { checked: 0, refunded: 0, pending: 0, failed: 0, waiting: 0 }
  for (const r of await refundsToRetry(conn)) {
    if (Date.now() >= until.getTime()) break
    counts.checked++
    const out = await sendRefund(conn, r.id, { api })
    await afterRefundChange(conn, r.id)
    if (out.status === 'refunded') counts.refunded++
    else if (out.status === 'failed') counts.failed++
    else if (out.status === 'approved' && out.reason === null) counts.pending++
    else if (out.status === 'approved') counts.waiting++
  }
  return counts
}

// ---- our team's three buttons (the refunds switch) ----------------------------------------------------------------------------
const refuseWith = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message })
async function lockRefund(tx: Parameters<Parameters<typeof Db.transaction>[0]>[0], id: string) {
  const [r] = await tx.execute<{ id: string; status: string; back_via: string | null; stripe_refund_id: string | null; decided_at: string | null; ref: string; provider_id: string; amount: number; retried: boolean; stuck: boolean; disputed: boolean; partial: boolean; check_first: boolean }>(sql`
    select r.id, r.status::text status, r.back_via, r.stripe_refund_id, r.decided_at, o.ref, o.provider_id, coalesce(r.back_outside_pence, r.amount_pence) amount,
      coalesce(r.failure_reason = 'dispute_partial', false) partial, coalesce(r.failure_reason = 'dispute_check', false) check_first,
      ${disputeOpenOn('r.order_id')} disputed,
      exists (select 1 from public.activity_log l where l.action = 'admin.refund_retried' and l.metadata->>'refund' = r.id::text) retried,
      (r.status = 'approved' and r.back_via = 'stripe' and r.stripe_refund_id is null and r.decided_at < now() - make_interval(mins => ${RETRY_AFTER_MINUTES}) and not ${recordedPart('r')}) stuck
    from public.refunds r join public.orders o on o.id = r.order_id where r.id = ${id}::uuid for update of r`)
  if (!r) throw new TRPCError({ code: 'NOT_FOUND', message: 'That refund no longer exists.' })
  return r
}
/** J1 (the user, 21 Dec): Try again and Paid back another way wait while any dispute is open on the order, by hand or from Stripe: the
 *  bank may give the money back, and paying as well would pay the customer twice. */
export const DISPUTE_FIRST = 'Decide the dispute first.'
const CHECK_FIRST = 'The bank’s claim on this booking was lost. Check whether it covered this refund first, then send it or mark it paid back another way.'
const PARTIAL = 'The customer’s bank returned part of this refund through a dispute, so Stripe can’t send it. Pay the rest by hand, then mark it paid back another way.'

/** OR-1: before a failed refund is marked paid back another way, Stripe is asked whether a refund for it went through after all (a Try
 *  again that reached Stripe but whose answer was lost). One found that isn't failed is saved on the row (the one save) and the
 *  button refused; Stripe not answering refuses it too, as it couldn't be checked. Outside any transaction. */
export async function stripeHasIt(conn: Conn, refundId: string, api?: RefundApi): Promise<'found' | 'none' | 'unchecked'> {
  const [r] = await conn.execute<{ status: string; stripe_refund_id: string | null; intent: string | null; ref: string; provider_id: string; amount: number }>(sql`
    select r.status::text status, r.stripe_refund_id, p.stripe_payment_intent_id intent, o.ref, o.provider_id, coalesce(r.back_outside_pence, r.amount_pence) amount
    from public.refunds r join public.orders o on o.id = r.order_id left join public.payments p on p.id = o.payment_id where r.id = ${refundId}::uuid`)
  // nothing paid through Stripe on it (no_stripe_payment): nothing to ask
  if (!r || r.status !== 'failed' || !r.intent) return 'none'
  let found: Awaited<ReturnType<typeof findStripeRefund>>
  try {
    found = await findStripeRefund(api ?? requireStripe(), r.intent, refundId)
  } catch {
    return 'unchecked'
  }
  if (!found) return 'none'
  const out = outcomeOf(found)
  if (await saveStripeOutcome(conn, refundId, { status: r.status, stripeRefundId: r.stripe_refund_id }, { status: out.status, stripeId: found.id, reason: out.reason }))
    await logActivity(conn, { ...SYSTEM, organisationId: r.provider_id, action: 'refund.sent', targetType: 'order', targetId: r.ref, metadata: { refund: refundId, pounds: (r.amount / 100).toFixed(2), stripe: found.id, stripeStatus: found.status, found: true } })
  return 'found'
}

/** Q1-B: whether Stripe holds any refund of `intent` that isn't failed or cancelled (a failed late refund that went through after all). */
async function anyLiveRefund(intent: string, api?: RefundApi): Promise<boolean | null> {
  try {
    const list = await (api ?? requireStripe()).refunds.list({ payment_intent: intent, limit: 100 })
    return list.data.some((r) => r.status !== 'failed' && r.status !== 'canceled')
  } catch {
    return null
  }
}

/** Q1 (the user 21 Dec): a late or stray payment's refund Stripe failed, paid back by our team another way, with a note. Stripe is
 *  asked first (Q1-B); then, once only (under a lock on the Stripe refund), logged; a late booking's payment becomes refunded (its page
 *  then says so, and its refund email, if not sent yet, says our team paid it: checkout/emails.mts). */
export async function latePaidAnotherWay(conn: typeof Db, input: { stripeRefundId: string; note: string }, by: { userId: string; ip: string | null }, api?: RefundApi) {
  const [line] = await conn.execute<{ ref: string; intent: string | null; pounds: string | null; why: string | null }>(sql`
    select f.target_id ref, f.metadata->>'intent' intent, f.metadata->>'pounds' pounds, f.metadata->>'why' why from public.activity_log f
    where f.action = 'checkout.late_refund_failed' and f.metadata->>'stripe' = ${input.stripeRefundId} order by f.id limit 1`)
  if (!line) throw new TRPCError({ code: 'NOT_FOUND', message: 'That failed refund no longer exists.' })
  if (line.intent) {
    const live = await anyLiveRefund(line.intent, api)
    if (live === null) throw refuseWith('Stripe couldn’t be checked, so we can’t tell whether it refunded this after all. Try again in a few minutes.')
    if (live) throw refuseWith('Stripe has refunded this after all, so there is nothing to pay.')
  }
  const paymentId = await conn.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`late-refund-settle:${input.stripeRefundId}`}))`)
    const [done] = await tx.execute(sql`select 1 from public.activity_log where action = 'admin.late_refund_paid_another_way' and metadata->>'stripe' = ${input.stripeRefundId} limit 1`)
    if (done) throw refuseWith('This one is already marked as paid back.')
    await logActivity(tx, { actorUserId: by.userId, actorIdentity: 'admin', action: 'admin.late_refund_paid_another_way', targetType: 'payment', targetId: line.ref, metadata: { stripe: input.stripeRefundId, pounds: line.pounds, reason: input.note }, ip: by.ip })
    if (line.why === 'other_payment') return null
    const [p] = await tx.execute<{ id: string }>(sql`update public.payments set status = 'refunded', updated_at = now() where ref = ${line.ref} and status::text in ('failed', 'refunded') returning id`)
    return p?.id ?? null
  })
  if (paymentId) await afterPayment(conn, paymentId)
  return { ok: true }
}

export const refundMoneyRouter = createTRPCRouter({
  latePaidAnotherWay: adminProcedure('admin.refunds.decide')
    .input(z.object({ stripeRefundId: z.string().regex(/^re_[A-Za-z0-9]+$/), note: z.string().trim().min(10, 'Say how it was paid back, in at least 10 characters.').max(500, 'Keep it to 500 characters.') }))
    .mutation(({ ctx, input }) => latePaidAnotherWay(ctx.db, input, { userId: ctx.user.id, ip: ctx.ip })),

  // Try again: a refund Stripe failed or refused, or one never sent (Stripe couldn't be reached since it was approved)
  retry: adminProcedure('admin.refunds.decide')
    // `checked`: "Send it" on a refund held after a lost hand dispute, once our team has checked the bank's claim didn't cover it
    .input(z.object({ id: z.string().uuid(), checked: z.boolean().optional() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.transaction(async (tx) => {
        const r = await lockRefund(tx, input.id)
        if (r.back_via !== 'stripe' || !(r.status === 'failed' || r.stuck)) throw refuseWith(r.status === 'refunded' ? 'This refund has already gone back to the customer.' : 'This refund is already on its way through Stripe.')
        if (r.disputed) throw refuseWith(DISPUTE_FIRST)
        // P3F-1: the bank returned part of it; Stripe would pay all of it again
        if (r.partial) throw refuseWith(PARTIAL)
        if (r.check_first && !input.checked) throw refuseWith(CHECK_FIRST)
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: r.provider_id, action: 'admin.refund_retried', targetType: 'order', targetId: r.ref, metadata: { refund: r.id, pounds: (r.amount / 100).toFixed(2), ...(r.check_first ? { checked: true } : {}) }, ip: ctx.ip })
      })
      const out = await sendRefund(ctx.db, input.id, { again: true, by: ctx.user.id, wait: true })
      await afterRefundChange(ctx.db, input.id)
      return out
    }),

  // A refund to send by bank transfer (our team's invoice bookings): marked paid once our team has sent it
  paidByTransfer: adminProcedure('admin.refunds.decide')
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const out = await ctx.db.transaction(async (tx) => {
        const r = await lockRefund(tx, input.id)
        if (r.status !== 'approved' || r.back_via !== 'bank') throw refuseWith(r.status === 'refunded' ? 'This refund is already marked as paid.' : 'This refund isn’t one to pay by bank transfer.')
        await tx.execute(sql`update public.refunds set status = 'refunded', refunded_at = now() where id = ${r.id}::uuid`)
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: r.provider_id, action: 'admin.refund_paid_by_transfer', targetType: 'order', targetId: r.ref, metadata: { refund: r.id, pounds: (r.amount / 100).toFixed(2) }, ip: ctx.ip })
        return { ok: true }
      })
      await afterRefundChange(ctx.db, input.id)
      return out
    }),

  // Paid back another way (Q3, the user 19 Dec): a Stripe refund that failed, and failed again after Try again, paid to the customer
  // some other way (a bank transfer), with a note; logged. Its way back stays as saved, so its history still says Stripe failed.
  paidAnotherWay: adminProcedure('admin.refunds.decide')
    .input(z.object({ id: z.string().uuid(), note: z.string().trim().min(10, 'Say how it was paid back, in at least 10 characters.').max(500, 'Keep it to 500 characters.') }))
    .mutation(async ({ ctx, input }) => {
      // a dispute open on the order first (J1): read here so its words aren't hidden behind Stripe's; checked again under the lock
      const [held] = await ctx.db.execute(sql`select 1 from public.refunds r where r.id = ${input.id}::uuid and ${disputeOpenOn('r.order_id')}`)
      if (held) throw refuseWith(DISPUTE_FIRST)
      // Stripe first, outside the transaction (OR-1): a refund that went through after all is never paid a second time
      const at = await stripeHasIt(ctx.db, input.id)
      if (at === 'found') {
        await afterRefundChange(ctx.db, input.id)
        throw refuseWith('Stripe has refunded this one after all, so there is nothing to pay. It now shows as refunded.')
      }
      if (at === 'unchecked') throw refuseWith('Stripe couldn’t be checked, so we can’t tell whether it refunded this after all. Try again in a few minutes.')
      const out = await ctx.db.transaction(async (tx) => {
        const r = await lockRefund(tx, input.id)
        if (r.status !== 'failed') throw refuseWith(r.status === 'refunded' ? 'This refund has already gone back to the customer.' : 'Only a refund Stripe failed can be marked as paid back another way.')
        if (r.disputed) throw refuseWith(DISPUTE_FIRST)
        if (!r.retried && !r.partial && !r.check_first) throw refuseWith('Try again first: Stripe may take it this time.')
        await tx.execute(sql`update public.refunds set status = 'refunded', refunded_at = now() where id = ${r.id}::uuid`)
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: r.provider_id, action: 'admin.refund_paid_another_way', targetType: 'order', targetId: r.ref, metadata: { refund: r.id, pounds: (r.amount / 100).toFixed(2), reason: input.note }, ip: ctx.ip })
        return { ok: true }
      })
      await afterRefundChange(ctx.db, input.id)
      return out
    }),
})
