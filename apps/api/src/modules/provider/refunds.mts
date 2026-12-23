import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { sql } from '@readtraining/db'
import { can } from '@readtraining/permissions'

import { logActivity } from '../../lib/activity.mjs'
import { leftOf } from '../../lib/money.mjs'
import { isOpenRefund, refundIsOpen } from '../../lib/refundOpen.mjs'
import { addNotice } from '../../lib/notifications.mjs'
import { bankHolidays } from '../../lib/workingDays.mjs'
import { createTRPCRouter, orgProcedure } from '../../trpc/trpc.mjs'
import { chargebackOpen, lockOrder, moneySums } from '../admin/money.mjs'
import { answerByOf } from '../admin/refundDecision.mjs'
import { afterRefundChange } from '../admin/refundEmails.mjs'
import { replacedByDateCancel } from '../../lib/cancelledDate.mjs'

// A learner's refund requests to the provider (M5-13; the page is M5-14). Only a learner's own request (asked_by learner) comes here:
// our team's own refunds and the system's never do (D2). The provider accepts all or part, or rejects; our team then approves an
// accepted one (M5-15). Reading is `provider.refunds.view` (owner, admin, support, accounts: a suspended provider can still read);
// deciding is `provider.refunds.decide` (owner, admin, accounts: a money decision, the user, 18 Dec). Amounts go only to the roles that
// see money. Every figure is the shared one: what is left is lib/money.mts leftOf over admin money's moneySums (L2), the chargeback
// check is chargebackOpen, the answer-by day is admin/refundDecision.mts answerByOf (3 working days, D2: our team's rule and M5-18
// read the same).

const PER_PAGE = 10
const TABS = {
  waiting: sql.raw(`r.status = 'requested'`),
  accepted: sql.raw(`r.status = 'accepted'`),
  rejected: sql.raw(`r.status = 'rejected'`),
  done: sql.raw(`r.status::text in ('approved', 'declined', 'refunded', 'failed', 'withdrawn')`),
} as const
type Tab = keyof typeof TABS

type Row = {
  id: string; ref: string; payment_ref: string | null; buyer_name: string; buyer_email: string; course_title: string; starts_on: string | null
  status: string; back_via: string | null; reason: string; asked_pence: number; amount_pence: number; provider_reply: string | null; decision_note: string | null
  provider_decided_at: string | null; created_at: string; asked_day: string; order_status: string; paid: number; replaced: boolean
  given: number; open_refunds: number; open_disputes: number; requested_by: string | null
}
const FIELDS = sql`
  r.id, o.ref, (select p.ref from public.payments p where p.id = o.payment_id) payment_ref, o.buyer_name, o.buyer_email, o.course_title,
  coalesce(k.starts_on, o.starts_on)::text starts_on, r.status::text status, r.back_via, r.reason, r.asked_pence, r.amount_pence, r.provider_reply, r.decision_note,
  r.provider_decided_at, r.created_at, (r.created_at at time zone 'Europe/London')::date::text asked_day, o.status::text order_status, ${replacedByDateCancel('r.id')} replaced,
  (o.gross_pence - o.discount_pence)::int paid, ${moneySums('o')}, r.requested_by`
const FROM = sql`public.refunds r join public.orders o on o.id = r.order_id left join public.cohorts k on k.id = o.cohort_id`

/** What is left on the order not counting this request (what it can be accepted for, at most), from the shared rule. */
const leftBesides = (r: Pick<Row, 'order_status' | 'paid' | 'given' | 'open_refunds' | 'open_disputes' | 'status' | 'amount_pence'>) =>
  leftOf({ status: r.order_status, paid: r.paid, given: r.given, openRefunds: r.open_refunds - (isOpenRefund(r.status) ? r.amount_pence : 0), openDisputes: r.open_disputes })

function requestOf(r: Row, money: boolean, holidays: Set<string>) {
  return {
    // the request itself (an order can have several over time: one withdrawn, then asked again), so the page opens exactly it
    id: r.id,
    ref: r.ref,
    paymentRef: r.payment_ref,
    learner: { name: r.buyer_name, email: r.buyer_email },
    course: r.course_title,
    startsOn: r.starts_on,
    // the state as the order page words it (one map): an approved refund settled by hand before refunds were automatic is recorded (R1)
    // replaced by the offer when its date was cancelled (outside review #4, #6)
    state: r.status === 'approved' && !r.back_via ? 'recorded' : r.status === 'withdrawn' && r.replaced ? 'replaced' : r.status,
    reason: r.reason,
    reply: r.provider_reply,
    // our team's reason, when we declined it or decided it instead of the provider (H1)
    ourNote: r.replaced ? null : r.decision_note,
    askedAt: new Date(r.created_at).toISOString(),
    decidedAt: r.provider_decided_at ? new Date(r.provider_decided_at).toISOString() : null,
    // 3 working days to answer while it waits for the provider (D2)
    answerBy: r.status === 'requested' ? answerByOf(r.asked_day, holidays) : null,
    // money only for the roles that see it (support reads the request without its amounts)
    money: money ? { paidPence: r.paid, askedPence: r.asked_pence, amountPence: r.amount_pence, leftPence: leftBesides(r) } : null,
  }
}

const reply = z.string().trim().max(1000, 'Keep it to 1,000 characters.').optional()

export const providerRefundsRouter = createTRPCRouter({
  // The provider's learner requests, 10 a page, by tab, with each tab's count. Waiting is a work queue, so the oldest first (the
  // soonest answer-by first: the page and the Dashboard's to-do read it so, the user, 18 Dec); the other tabs newest first
  list: orgProcedure('provider.refunds.view')
    .input(z.object({ tab: z.enum(['waiting', 'accepted', 'rejected', 'done']).default('waiting'), page: z.number().int().min(1).max(10000).default(1) }))
    .query(async ({ ctx, input }) => {
      const mine = sql`o.provider_id = ${input.organisationId}::uuid and r.asked_by = 'learner'`
      const [[counts], holidays] = await Promise.all([
        ctx.db.execute<Record<Tab, number>>(sql`
          select count(*) filter (where ${TABS.waiting})::int waiting, count(*) filter (where ${TABS.accepted})::int accepted,
                 count(*) filter (where ${TABS.rejected})::int rejected, count(*) filter (where ${TABS.done})::int done
          from ${FROM} where ${mine}`),
        bankHolidays(),
      ])
      // past the last page (an old address, or requests answered since): the last page, as the other lists do (OR-12), never
      // "Nothing waiting" while requests wait
      const page = Math.min(input.page, Math.max(1, Math.ceil(counts[input.tab as Tab] / PER_PAGE)))
      const rows = await ctx.db.execute<Row>(sql`select ${FIELDS} from ${FROM} where ${mine} and ${TABS[input.tab as Tab]} order by ${input.tab === 'waiting' ? sql`r.created_at asc, r.id` : sql`r.created_at desc, r.id`} limit ${PER_PAGE} offset ${(page - 1) * PER_PAGE}`)
      const money = can(ctx.actor, 'provider.finance.view', { organisationId: input.organisationId })
      return { requests: rows.map((r) => requestOf(r, money, holidays.days)), counts, perPage: PER_PAGE, page }
    }),

  // One request, by its course's order reference (RT-): the order's latest learner request, or the one named by `id` (a row of the
  // list: an older one of the same order). Anyone else's, or our team's own: not found
  get: orgProcedure('provider.refunds.view')
    .input(z.object({ ref: z.string().trim().max(60), id: z.string().uuid().optional() }))
    .query(async ({ ctx, input }) => {
      const [r] = await ctx.db.execute<Row>(sql`select ${FIELDS} from ${FROM}
        where o.ref = ${input.ref} and o.provider_id = ${input.organisationId}::uuid and r.asked_by = 'learner' ${input.id ? sql`and r.id = ${input.id}::uuid` : sql``}
        order by r.created_at desc limit 1`)
      if (!r) throw new TRPCError({ code: 'NOT_FOUND', message: 'This refund request was not found.' })
      const money = can(ctx.actor, 'provider.finance.view', { organisationId: input.organisationId })
      return requestOf(r, money, (await bankHolidays()).days)
    }),

  // Accept (all, or part with a written reply) or reject (with a written reply), once
  decide: orgProcedure('provider.refunds.decide')
    .input(z.object({ ref: z.string().trim().max(60), decision: z.enum(['accept', 'reject']), amountPence: z.number().int().min(1).max(100_000_000).optional(), reply }))
    .mutation(async ({ ctx, input }) => {
      const words = input.reply?.trim() ?? ''
      const refuse = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message })
      if (input.decision === 'reject' && words.length < 10) throw refuse('Tell the customer why, in at least 10 characters.')
      const out = await ctx.db.transaction(async (tx) => {
        // the request first, then the order: the same order withdraw and our team's decide lock them in. The order's OPEN learner
        // request (the shared open rule; one at a time), never just the latest: with none open, the latest one's state is said in words
        const mine = sql`o.ref = ${input.ref} and o.provider_id = ${input.organisationId}::uuid and r.asked_by = 'learner'`
        const [req] = await tx.execute<{ id: string; order_id: string; status: string; asked_pence: number; amount_pence: number; requested_by: string | null }>(sql`
          select r.id, r.order_id, r.status::text status, r.asked_pence, r.amount_pence, r.requested_by from public.refunds r join public.orders o on o.id = r.order_id
          where ${mine} and ${refundIsOpen('r')} order by r.created_at desc limit 1 for update of r`)
        if (!req) {
          const [last] = await tx.execute<{ status: string }>(sql`select r.status::text status from public.refunds r join public.orders o on o.id = r.order_id
            where ${mine} order by r.created_at desc limit 1`)
          if (!last) throw new TRPCError({ code: 'NOT_FOUND', message: 'This refund request was not found.' })
          throw refuse(last.status === 'withdrawn' ? 'The customer withdrew this request, so there is nothing to decide.' : 'This request was already answered.')
        }
        if (req.status !== 'requested') throw refuse('This request was already answered.')
        const o = await lockOrder(tx, req.order_id)
        const [g] = await tx.execute<{ name: string }>(sql`select name from public.organisations where id = ${o.provider_id}::uuid`)
        let amount: number | null = null
        if (input.decision === 'accept') {
          if (await chargebackOpen(tx, o.id)) throw refuse('The customer disputed this payment with their bank, so it can’t be refunded now. Reject it, or contact us.')
          const [sums] = await tx.execute<{ given: number; open_refunds: number; open_disputes: number }>(sql`select ${moneySums('o')} from public.orders o where o.id = ${o.id}::uuid`)
          const left = leftOf({ status: o.status, paid: o.gross_pence - o.discount_pence, given: sums.given, openRefunds: sums.open_refunds - req.amount_pence, openDisputes: sums.open_disputes })
          const most = Math.min(req.asked_pence, left)
          if (most <= 0) throw refuse('Nothing is left to refund on this order. Reject it, or contact us.')
          amount = input.amountPence ?? most
          if (amount > req.asked_pence) throw refuse(`The customer asked for £${(req.asked_pence / 100).toFixed(2)}: accept that or less.`)
          if (amount > left) throw refuse(`Only £${(left / 100).toFixed(2)} is left on this order: accept that or less.`)
          // a part accept (less than the most it can be accepted for) needs a written reply, so the customer knows why they get less (B4).
          // Accepting all that is left is a full accept, even when a lost dispute or another refund already gave part of it back
          if (amount < most && words.length < 10) throw refuse('Tell the customer why they get less, in at least 10 characters.')
          await tx.execute(sql`update public.refunds set status = 'accepted', amount_pence = ${amount}, provider_reply = ${words || null},
            provider_decided_by = ${ctx.user.id}::uuid, provider_decided_at = now() where id = ${req.id}::uuid`)
        } else {
          // final for the customer (RQ1); the booking goes back into the next payout run by itself (a payout held for it waits for release)
          await tx.execute(sql`update public.refunds set status = 'rejected', provider_reply = ${words}, provider_decided_by = ${ctx.user.id}::uuid,
            provider_decided_at = now() where id = ${req.id}::uuid`)
        }
        await logActivity(tx, {
          actorUserId: ctx.user.id, actorIdentity: 'provider', organisationId: o.provider_id,
          action: input.decision === 'accept' ? 'provider.refund_accepted' : 'provider.refund_rejected', targetType: 'order', targetId: o.ref,
          metadata: { ...(amount !== null ? { pounds: (amount / 100).toFixed(2), asked: (req.asked_pence / 100).toFixed(2) } : {}), ...(words ? { reason: words } : {}) }, ip: ctx.ip,
        })
        // the customer's bell (their own money, so the amount is shown); the email comes with M5-17. Nothing tells our team yet: the
        // Dashboard count and Refunds tab are M5-15's, the admins' alert M5-17's
        if (req.requested_by) {
          await addNotice(tx, req.requested_by, {
            kind: 'learner.refund',
            // never promise the money yet: our team approves an accepted request, and may still decline it (D2)
            title: amount !== null ? `${g.name} accepted your refund request (£${(amount / 100).toFixed(2)}). ReadTraining is now processing it` : `${g.name} didn't accept your refund request`,
            link: `/account/bookings/${o.ref}`,
          })
        }
        return { ok: true, amountPence: amount, refundId: req.id }
      })
      // after the commit: the learner's email, and our refund admins' when accepted (M5-17)
      await afterRefundChange(ctx.db, out.refundId)
      return { ok: true, amountPence: out.amountPence }
    }),
})
