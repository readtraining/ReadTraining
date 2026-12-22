import { createHmac, timingSafeEqual } from 'node:crypto'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { sql } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { disputeOpenOn } from '../../lib/refundOpen.mjs'
import { siteUrl } from '../../lib/supabase.mjs'
import { approveRefund, lockOrder, moneyOf, cancelFreeOrder, creditCardFee } from '../admin/money.mjs'
import { sendRefund } from '../admin/refundSend.mjs'
import { afterRefundChange } from '../admin/refundEmails.mjs'
import { ukToday } from '../provider/courses.mjs'
import { choiceDeadline, waitingOn } from '../../lib/cancelledDate.mjs'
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
  state: 'waiting' | 'refunded' | 'moved' | 'closed'; deadline: string | null; leftPence: number; free: boolean; disputed: boolean
}
/** What the choice page shows: the booking only (never its learners or payment details), its state and what can be chosen. */
export async function choiceView(db: Writer, orderId: string): Promise<ChoiceView> {
  const [r] = await db.execute<{ ref: string; course: string; provider: string; starts_on: string | null; reason: string | null; waiting: boolean; status: string; cancelled: boolean; deadline: string | null; disputed: boolean }>(sql`
    select o.ref, o.course_title course, coalesce(o.seller_name, g.name) provider, coalesce(k.starts_on, o.starts_on)::text starts_on, k.cancel_reason reason,
      ${waitingOn('o')} waiting, o.status::text status, k.cancelled_at is not null cancelled, ${choiceDeadline('o')}::text deadline, ${disputeOpenOn('o.id')} disputed
    from public.orders o join public.organisations g on g.id = o.provider_id left join public.cohorts k on k.id = o.cohort_id where o.id = ${orderId}::uuid`)
  const o = await lockFree(db, orderId)
  const m = await moneyOf(db, o)
  const state = r.waiting ? 'waiting' : r.status === 'refunded' ? 'refunded' : !r.cancelled ? 'moved' : 'closed'
  // the provider's reason only, never our team's (H1)
  return { ref: r.ref, course: r.course, provider: r.provider, startsOn: r.starts_on, reason: r.reason, state, deadline: r.deadline, leftPence: Math.max(0, m.left), free: m.paid <= 0, disputed: r.disputed }
}
// the order's row as moneyOf reads it, without a lock (a read)
async function lockFree(db: Writer, id: string) {
  const [o] = await db.execute<Parameters<typeof moneyOf>[1]>(sql`select id, ref, provider_id, gross_pence, discount_pence, method, status, fee_bps, commission_bps, buyer_name, course_title from public.orders where id = ${id}::uuid`)
  return o
}

export type Chooser = { kind: 'buyer' } | { kind: 'system' } | { kind: 'staff'; userId: string; ip: string | null }

/**
 * A full refund of what is left on a booking waiting for its buyer's choice (the buyer's choice page, our team on their behalf, or
 * the 14-day step), approved by the rule (T7: outside the admins' limits, `asked_by 'system'`), through the same steps as an approved
 * refund (approveRefund: the ledger, the wallet's share, how it goes back). A £0 booking has nothing to refund: the 14-day step
 * cancels it instead (cancelFreeOrder); the buyer chooses another date. Under the order's lock, so a second choice (or the step at
 * the same moment) is told it is already chosen.
 */
export async function refundCancelledDate(db: typeof Db, orderId: string, by: Chooser): Promise<{ refundId: string | null; cancelled?: boolean }> {
  const out = await db.transaction(async (tx: Tx) => {
    const o = await lockOrder(tx, orderId)
    const [w] = await tx.execute<{ waiting: boolean; disputed: boolean; cohort_id: string | null }>(sql`
      select ${waitingOn('o')} waiting, ${disputeOpenOn('o.id')} disputed, o.cohort_id from public.orders o where o.id = ${o.id}::uuid`)
    if (!w?.waiting) throw new TRPCError({ code: 'CONFLICT', message: 'A choice has already been made for this booking.' })
    if (w.disputed) throw new TRPCError({ code: 'CONFLICT', message: 'This payment is disputed with the bank, so the dispute decides its money.' })
    const m = await moneyOf(tx, o)
    if (m.paid <= 0) {
      if (by.kind !== 'system') throw new TRPCError({ code: 'BAD_REQUEST', message: 'This booking was free, so there is nothing to refund. Choose another date instead.' })
      await cancelFreeOrder(tx, o, 'The provider cancelled the date and no other date was chosen')
      await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: o.provider_id, action: 'order.cancelled_date_closed', targetType: 'order', targetId: o.ref, metadata: {}, ip: null })
      return { refundId: null, cancelled: true }
    }
    if (m.left <= 0) throw new TRPCError({ code: 'CONFLICT', message: 'Nothing is left to refund on this booking.' })
    // the card fee's payer, as it was when the date was cancelled (never today's setting: the F4-1 lesson)
    const [c] = await tx.execute<{ fee: string | null }>(sql`
      select metadata->>'fee' fee from public.activity_log where action = 'cohort.cancelled_with_bookings' and target_id = ${w.cohort_id} order by id limit 1`)
    const [r] = await tx.execute<{ id: string }>(sql`
      insert into public.refunds (order_id, amount_pence, asked_pence, reason, kind, asked_by, status)
      values (${o.id}::uuid, ${m.left}, ${m.left}, 'The provider cancelled the date', 'refund', 'system', 'requested') returning id`)
    const back = await approveRefund(tx, o, { id: r.id, extraId: null }, m.left, { by: by.kind === 'staff' ? by.userId : null, note: null })
    if (c?.fee === 'readtraining') await creditCardFee(tx, o, r.id, m.left)
    await logActivity(tx, {
      actorUserId: by.kind === 'staff' ? by.userId : null, actorIdentity: by.kind === 'staff' ? 'admin' : 'system', organisationId: o.provider_id,
      action: 'refund.date_cancelled', targetType: 'order', targetId: o.ref,
      metadata: { pounds: (m.left / 100).toFixed(2), chosenBy: by.kind, back: back.via, refund: r.id, fee: c?.fee ?? 'provider' }, ip: by.kind === 'staff' ? by.ip : null,
    })
    return { refundId: r.id, back }
  })
  if (!out.refundId) return out
  // the card's part to Stripe after the commit (the nightly retry sends one that couldn't go now), then the emails its state calls for
  if (out.back?.via === 'stripe' && out.back.outsidePence > 0) await sendRefund(db, out.refundId, { wait: by.kind !== 'system' })
  await afterRefundChange(db, out.refundId)
  return { refundId: out.refundId }
}

// ---- the 14-day step (the daily job) ------------------------------------------------------------------------------------------------
/** The bookings whose 14 days are over (UK days), unchosen, with no open dispute (J1: the dispute decides their money). */
export const lapsedChoices = (db: Writer, limit = 200) => db.execute<{ id: string; ref: string; deadline: string }>(sql`
  select o.id, o.ref, ${choiceDeadline('o')}::text deadline from public.orders o
  where ${waitingOn('o')} and ${choiceDeadline('o')} < ${ukToday()}::date and not ${disputeOpenOn('o.id')}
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
