import type Stripe from 'stripe'

import { sql } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { partsOf } from '../../lib/recordedParts.mjs'
import { outcomeOf, refundKey } from '../../lib/stripeRefund.mjs'
import { SERVER_LOG, saveStripeOutcome } from '../admin/refundSend.mjs'
import { takeOutOfPayouts } from '../admin/payouts.mjs'
import { afterRefundChange, sendAdminAlerts } from '../admin/refundEmails.mjs'

// Stripe's refund messages (M5-16): refund.created, refund.updated and refund.failed, one handler. A refund we made carries our
// refund's id (metadata.refund_id, lib/stripeRefund.mts); one our team recorded from Stripe's dashboard (admin.refunds.record) is
// matched by its Stripe id. Stripe sends them in no fixed order and may repeat them, so a row only ever moves forward: being refunded
// (pending, requires_action) < refunded (succeeded) < failed (a refund can fail after it succeeded, never the other way). The ledger
// moved at approval and is never touched here: a refund that fails leaves Read Training owing the customer, which our team sees in
// Failed (Try again, Paid back another way) and is emailed about, once. The late-payment refunds (metadata payment_id) are the
// checkout's own; a refund made in Stripe's dashboard on one of our payments is logged for our team to record (S3), never applied.

type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]
type Row = { status: string; back_via: string | null; stripe_refund_id: string | null; failure_reason: string | null }
const RANK: Record<string, number> = { approved: 0, refunded: 1, failed: 2 }
const SYSTEM = { actorUserId: null, actorIdentity: 'system' as const, ip: null }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** What a refund message does to its row:
 *  - missing: no such row (our metadata names a record we don't have);
 *  - settled: paid back another way after Stripe failed (refunded, still holding the failure): final, a late failure never undoes it;
 *  - adopt: the row hasn't saved this refund yet: approved and never saved, or failed and this refund is the very attempt the row is
 *    waiting for (its metadata `attempt` is the key the row's next send uses, refundKey: architecture review M16-1, so an older
 *    attempt's late message can never mark the row refunded): take its id and its outcome;
 *  - other: a refund the row has moved past (an older one that failed before a Try again), or a row not sent through Stripe;
 *  - forward / same / behind: the row's own refund, its outcome ahead of, level with or behind the row (only forward changes it). */
export type EventStep = 'missing' | 'settled' | 'adopt' | 'other' | 'forward' | 'same' | 'behind'
export function eventStep(row: Row | null, refund: Pick<Stripe.Refund, 'id' | 'status' | 'failure_reason' | 'metadata'>, expectedKey: string | null = null): EventStep {
  if (!row) return 'missing'
  if (row.back_via !== 'stripe' || !(row.status in RANK)) return 'other'
  if (row.status === 'refunded' && row.failure_reason) return 'settled'
  const out = outcomeOf(refund)
  if (row.stripe_refund_id !== refund.id) {
    if (!row.stripe_refund_id && row.status === 'approved') return 'adopt'
    return row.status === 'failed' && expectedKey !== null && refund.metadata?.attempt === expectedKey ? 'adopt' : 'other'
  }
  const ahead = RANK[out.status] - RANK[row.status]
  return ahead > 0 ? 'forward' : ahead === 0 ? 'same' : 'behind'
}

/** The webhook's handler for refund.created / refund.updated / refund.failed, inside its transaction. */
export async function refundEvent(tx: Tx, event: Stripe.Event): Promise<void> {
  const refund = event.data.object as Stripe.Refund
  const intent = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id ?? null
  const ours = refund.metadata?.refund_id && UUID.test(refund.metadata.refund_id) ? refund.metadata.refund_id : null
  // ours by our metadata; else one our team recorded from the dashboard, by its Stripe id
  const [row] = await tx.execute<Row & { id: string; ref: string; provider_id: string; amount: number; refusal_log: string | null; server_log: string | null }>(sql`
    select r.id, r.status::text status, r.back_via, r.stripe_refund_id, r.failure_reason, o.ref, o.provider_id, coalesce(r.back_outside_pence, r.amount_pence) amount,
      (select max(l.id)::text from public.activity_log l where l.action = 'refund.failed' and l.metadata->>'refund' = r.id::text) refusal_log, ${SERVER_LOG} server_log
    from public.refunds r join public.orders o on o.id = r.order_id
    where ${ours ? sql`r.id = ${ours}::uuid` : sql`r.stripe_refund_id = ${refund.id}`} for update of r`)
  const log = (action: string, metadata: Record<string, unknown>, target?: { type: string; id: string; org?: string | null }) =>
    logActivity(tx, { ...SYSTEM, organisationId: target?.org ?? row?.provider_id ?? null, action, targetType: target?.type ?? 'order', targetId: target?.id ?? row?.ref ?? refund.id, metadata: { stripe: refund.id, stripeStatus: refund.status, event: event.type, ...metadata } })

  if (ours || row) {
    // the key the row's next send would use: a refund made with it is the attempt the row is waiting for
    const expected = row ? refundKey(row.id, { stripeRefundId: row.stripe_refund_id, failed: row.status === 'failed', refusalLogId: row.refusal_log, serverErrorLogId: row.server_log }) : null
    const step = eventStep(row ?? null, refund, expected)
    if (step === 'missing') return void (await log('stripe.refund_unknown', { refund: ours }, { type: 'stripe_refund', id: refund.id }))
    if (step === 'adopt' || step === 'forward') {
      const out = outcomeOf(refund)
      const saved = await saveStripeOutcome(tx, row!.id, { status: row!.status, stripeRefundId: row!.stripe_refund_id }, { status: out.status, stripeId: refund.id, reason: out.reason, at: event.created })
      if (saved) await log(out.status === 'failed' ? 'refund.failed' : 'refund.sent', { refund: row!.id, pounds: (row!.amount / 100).toFixed(2), ...(out.reason ? { reason: out.reason } : {}), ...(step === 'adopt' ? { adopted: true } : {}) })
      // a Stripe dashboard refund our team recorded across bookings (M1): its other parts follow the first, forward only (being
      // refunded < refunded < failed), each with its own line (the failure emails go per part: refundEmails.mts OR-8)
      if (saved && step === 'forward') {
        for (const id of await partsOf(tx, refund.id)) {
          const [p] = await tx.execute<{ status: string; amount: number; failure_reason: string | null }>(sql`select status::text status, amount_pence amount, failure_reason from public.refunds where id = ${id}::uuid for update`)
          if (!p || !(p.status in RANK) || RANK[out.status] <= RANK[p.status]) continue
          // settled (paid back another way, or by a dispute): final, never failed again (the same rule as eventStep's 'settled')
          if (p.status === 'refunded' && p.failure_reason) continue
          await tx.execute(sql`update public.refunds set status = ${out.status}, failure_reason = ${out.reason},
            refunded_at = ${out.status === 'refunded' ? sql`to_timestamp(${event.created})` : sql`refunded_at`} where id = ${id}::uuid`)
          await log(out.status === 'failed' ? 'refund.failed' : 'refund.sent', { refund: id, pounds: (p.amount / 100).toFixed(2), part: true, ...(out.reason ? { reason: out.reason } : {}) })
        }
      }
      return
    }
    // paid back another way, and now Stripe's refund went through too (OR-1): the customer has been paid twice. Never applied (the
    // row is final), but Important and emailed to the refunds admins once per Stripe refund (refundEmails.mts sendAdminAlerts)
    if (step === 'settled' && outcomeOf(refund).status === 'refunded') {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`paid-twice:${refund.id}`}))`)
      const [had] = await tx.execute(sql`select 1 from public.activity_log where action = 'refund.paid_twice' and metadata->>'stripe' = ${refund.id} limit 1`)
      if (!had) await log('refund.paid_twice', { refund: row!.id, pounds: (refund.amount / 100).toFixed(2) })
      return
    }
    // an older refund of the row, or one paid back another way: noted, nothing changed; a repeat or an older message: nothing at all
    if (step === 'other' || step === 'settled') await log('refund.event_ignored', { refund: row!.id, why: step })
    return
  }
  // the checkout's own refund of a late or stray payment (checkout/paid.mts): handled there; one that then fails (OR-4) leaves the
  // customer with no booking and no money: Important, emailed to the refunds admins, and listed in Admin › Refunds › Failed until our
  // team pays it back another way (the payment's status is left as it is: the customer was told; paying it makes it true)
  if (refund.metadata?.payment_id) {
    if (outcomeOf(refund).status === 'failed') return void (await lateRefundFailed(tx, refund))
    return void (await log('refund.event_ignored', { why: 'late_payment' }, { type: 'stripe_refund', id: refund.id }))
  }
  const [p] = intent ? await tx.execute<{ id: string; ref: string }>(sql`select id, ref from public.payments where stripe_payment_intent_id = ${intent}`) : []
  if (!p) return void (await log('refund.event_ignored', { why: 'not_ours' }, { type: 'stripe_refund', id: refund.id }))
  // a refund made in Stripe's dashboard on one of our payments: our team records it on its booking (S3), once per Stripe refund,
  // while it moved money. One that fails or is cancelled moved none: if it was listed, it leaves Made in Stripe (and the Dashboard
  // count) with a cleared line (architecture review M16-2); otherwise it is never listed
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`stripe-refund:${refund.id}`}))`)
  // the failure can come before the creation (Stripe keeps no order: M16-3), so it is cleared whether or not it was listed yet, and a
  // refund already cleared is never listed afterwards
  const [cleared] = await tx.execute(sql`select 1 from public.activity_log where action = 'stripe.refund_unrecorded_cleared' and target_id = ${refund.id} limit 1`)
  if (refund.status === 'failed' || refund.status === 'canceled') {
    if (!cleared) await log('stripe.refund_unrecorded_cleared', { payment: p.ref }, { type: 'stripe_refund', id: refund.id })
    return
  }
  if (cleared) return
  const [seen] = await tx.execute(sql`select 1 from public.activity_log where action = 'stripe.refund_unrecorded' and target_id = ${refund.id} limit 1`)
  if (seen) return
  const [g] = await tx.execute<{ provider_id: string }>(sql`select provider_id from public.orders where payment_id = ${p.id}::uuid order by created_at limit 1`)
  await log('stripe.refund_unrecorded', { payment: p.ref, pence: refund.amount, pounds: (refund.amount / 100).toFixed(2), created: refund.created }, { type: 'stripe_refund', id: refund.id, org: g?.provider_id ?? null })
  // its payment's bookings come out of every payout not sent yet (Phase 5, M5-25), so one drafted or approved before this refund
  // is never sent with them; they go into a later payout once our team records the refund (the payout hold reads the same rule)
  for (const o of await tx.execute<{ id: string; ref: string }>(sql`select id, ref from public.orders where payment_id = ${p.id}::uuid order by created_at, id for update`))
    await takeOutOfPayouts(tx, o, { userId: null, ip: null }, 'refund')
}

/** A late or stray payment's refund that Stripe failed or cancelled (OR-4, Q1, the user 21 Dec): logged once per Stripe refund
 *  (checkout.late_refund_failed, Important). The checkout's own failure at creation logs the same line (checkout/paid.mts). */
export async function lateRefundFailed(tx: Tx, refund: Pick<Stripe.Refund, 'id' | 'status' | 'failure_reason' | 'amount' | 'metadata' | 'payment_intent'>): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`late-refund-failed:${refund.id}`}))`)
  const [had] = await tx.execute(sql`select 1 from public.activity_log where action = 'checkout.late_refund_failed' and metadata->>'stripe' = ${refund.id} limit 1`)
  if (had) return
  const intent = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id ?? null
  const [p] = await tx.execute<{ ref: string }>(sql`select ref from public.payments where id::text = ${refund.metadata?.payment_id ?? ''}`)
  await logActivity(tx, { ...SYSTEM, action: 'checkout.late_refund_failed', targetType: 'payment', targetId: p?.ref ?? refund.metadata?.ref ?? refund.id,
    metadata: { stripe: refund.id, intent, pounds: (refund.amount / 100).toFixed(2), reason: outcomeOf(refund).reason, why: refund.metadata?.why ?? null } })
}

/** After the commit (before the webhook answers; never throws): the emails the refund's state now calls for (M5-17 afterRefundChange:
 *  the customer's refund-done, the refunds admins' admin-refund-failed, OR-8), and the admins' alerts kept by a log line (a refund paid
 *  twice, a failed late refund: sendAdminAlerts). */
export async function afterRefund(conn: typeof Db, refund: Stripe.Refund): Promise<void> {
  try {
    const ours = refund.metadata?.refund_id && UUID.test(refund.metadata.refund_id) ? refund.metadata.refund_id : null
    const [r] = await conn.execute<{ id: string }>(sql`
      select r.id from public.refunds r where ${ours ? sql`r.id = ${ours}::uuid` : sql`r.stripe_refund_id = ${refund.id}`}`)
    if (r) await afterRefundChange(conn, r.id)
    // the other parts of a recorded dashboard refund (M1): their emails too
    for (const id of await partsOf(conn, refund.id)) await afterRefundChange(conn, id)
    await sendAdminAlerts(conn, { stripe: refund.id })
  } catch (error) {
    console.error(`after refund ${refund.id}:`, error instanceof Error ? error.message : error)
  }
}
