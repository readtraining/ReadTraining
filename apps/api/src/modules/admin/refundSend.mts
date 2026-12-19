import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { sql } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { requireStripe } from '../../lib/stripe.mjs'
import { createStripeRefund, errorKind, findStripeRefund, outcomeOf, refundKey, type RefundApi } from '../../lib/stripeRefund.mjs'
import { adminProcedure, createTRPCRouter } from '../../trpc/trpc.mjs'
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

type Claimed = { id: string; status: string; kind: string; amount: number; stripe_refund_id: string | null; ref: string; provider_id: string; intent: string | null; refusal_log: string | null; server_log: string | null }
export type SendResult = { status: 'refunded' | 'approved' | 'failed' | 'skipped'; reason: string | null }

/** Sends one approved refund's card part to Stripe (`again`: our team's Try again, which may also take a failed row). */
export async function sendRefund(conn: Conn, refundId: string, o: { api?: RefundApi; again?: boolean; by?: string | null } = {}): Promise<SendResult> {
  const row = await conn.transaction(async (tx) => {
    const [r] = await tx.execute<Claimed & { back_via: string | null }>(sql`
      select r.id, r.status::text status, r.kind, r.back_via, r.back_outside_pence amount, r.stripe_refund_id, o.ref, o.provider_id, p.stripe_payment_intent_id intent,
        -- the log line of the latest refusal (refund.failed), which names a Try again's key after a refusal with no Stripe refund (Z1)
        (select max(l.id)::text from public.activity_log l where l.action = 'refund.failed' and l.metadata->>'refund' = r.id::text) refusal_log,
        ${SERVER_LOG} server_log
      from public.refunds r join public.orders o on o.id = r.order_id left join public.payments p on p.id = o.payment_id
      where r.id = ${refundId}::uuid for update of r skip locked`)
    if (!r || r.back_via !== 'stripe' || !(r.amount > 0)) return null
    const sendable = (r.status === 'approved' && !r.stripe_refund_id) || (o.again === true && r.status === 'failed')
    return sendable ? r : null
  })
  if (!row) return { status: 'skipped', reason: null }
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
  const [r] = await tx.execute<{ id: string; status: string; back_via: string | null; stripe_refund_id: string | null; decided_at: string | null; ref: string; provider_id: string; amount: number; retried: boolean; stuck: boolean }>(sql`
    select r.id, r.status::text status, r.back_via, r.stripe_refund_id, r.decided_at, o.ref, o.provider_id, coalesce(r.back_outside_pence, r.amount_pence) amount,
      exists (select 1 from public.activity_log l where l.action = 'admin.refund_retried' and l.metadata->>'refund' = r.id::text) retried,
      (r.status = 'approved' and r.back_via = 'stripe' and r.stripe_refund_id is null and r.decided_at < now() - make_interval(mins => ${RETRY_AFTER_MINUTES})) stuck
    from public.refunds r join public.orders o on o.id = r.order_id where r.id = ${id}::uuid for update of r`)
  if (!r) throw new TRPCError({ code: 'NOT_FOUND', message: 'That refund no longer exists.' })
  return r
}

export const refundMoneyRouter = createTRPCRouter({
  // Try again: a refund Stripe failed or refused, or one never sent (Stripe couldn't be reached since it was approved)
  retry: adminProcedure('admin.refunds.decide')
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.transaction(async (tx) => {
        const r = await lockRefund(tx, input.id)
        if (r.back_via !== 'stripe' || !(r.status === 'failed' || r.stuck)) throw refuseWith(r.status === 'refunded' ? 'This refund has already gone back to the customer.' : 'This refund is already on its way through Stripe.')
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: r.provider_id, action: 'admin.refund_retried', targetType: 'order', targetId: r.ref, metadata: { refund: r.id, pounds: (r.amount / 100).toFixed(2) }, ip: ctx.ip })
      })
      const out = await sendRefund(ctx.db, input.id, { again: true, by: ctx.user.id })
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
      const out = await ctx.db.transaction(async (tx) => {
        const r = await lockRefund(tx, input.id)
        if (r.status !== 'failed') throw refuseWith(r.status === 'refunded' ? 'This refund has already gone back to the customer.' : 'Only a refund Stripe failed can be marked as paid back another way.')
        if (!r.retried) throw refuseWith('Try again first: Stripe may take it this time.')
        await tx.execute(sql`update public.refunds set status = 'refunded', refunded_at = now() where id = ${r.id}::uuid`)
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: r.provider_id, action: 'admin.refund_paid_another_way', targetType: 'order', targetId: r.ref, metadata: { refund: r.id, pounds: (r.amount / 100).toFixed(2), reason: input.note }, ip: ctx.ip })
        return { ok: true }
      })
      await afterRefundChange(ctx.db, input.id)
      return out
    }),
})
