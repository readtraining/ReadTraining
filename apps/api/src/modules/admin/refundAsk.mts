import { z } from 'zod'
import { TRPCError } from '@trpc/server'

import { sql } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import { addNotice } from '../../lib/notifications.mjs'
import { adminProcedure, createTRPCRouter } from '../../trpc/trpc.mjs'
import { askRefund } from '../me/bookings.mjs'
import { afterRefundChange } from './refundEmails.mjs'
import type { RefundWhy } from '../me/refundStanding.mjs'

// "Ask on the customer's behalf" (M5-15, Q2, the user 19 Dec): a customer who phones or emails us for a refund gets a learner's
// request, made by the learner's own rules (askRefund), so the provider still decides it under its terms (D2). Its requester is the
// customer (the user, 19 Dec: so they can withdraw it, see it as theirs and are told of each answer); the admin who asked is logged
// with the refund's id, and our team's decide counts them as asking too, so they never approve it themselves. A guest buyer (no
// account) gets the request with no requester, and no bell. Any admin who sees orders may ask, as "Start a refund".
const REFUSED: Record<RefundWhy, string> = {
  nothing_left: 'This booking has nothing left to refund.',
  open: 'A refund for this booking is already waiting for a decision.',
  disputed: 'This payment is disputed with the bank, so the dispute decides it.',
  refused: 'A refund the customer asked for on this booking was already refused, and that answer is final. Start a refund of our own instead if it should still be refunded.',
  ended: 'This course has ended, so the provider is no longer asked. Start a refund of our own instead.',
  choosing: 'The provider cancelled this date, so the customer is choosing a full refund or another date. Choose for them on this page instead.',
}

export const refundAskRouter = createTRPCRouter({
  askForCustomer: adminProcedure('admin.orders.view')
    .input(z.object({ orderId: z.string().uuid(), reason: z.string().trim().min(10, 'Enter the customer’s reason, in at least 10 characters.').max(1000, 'Keep it to 1,000 characters.') }))
    .mutation(async ({ ctx, input }) => {
      const out = await ctx.db.transaction(async (tx) => {
        const [o] = await tx.execute<{ buyer: string | null; method: string; paid: number }>(sql`select buyer_user_id buyer, method, (gross_pence - discount_pence)::int paid from public.orders where id = ${input.orderId}::uuid`)
        if (!o) throw new TRPCError({ code: 'NOT_FOUND', message: 'That order no longer exists.' })
        if (o.method === 'free' || o.paid <= 0) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This booking has nothing to refund.' })
        const asked = await askRefund(tx, input.orderId, { requestedBy: o.buyer, reason: input.reason, ip: ctx.ip, refused: (why) => new TRPCError({ code: 'BAD_REQUEST', message: REFUSED[why] }) })
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: asked.providerId, action: 'admin.refund_asked_for_customer', targetType: 'order', targetId: asked.ref, metadata: { refund: asked.id, pounds: (asked.askedPence / 100).toFixed(2), reason: input.reason }, ip: ctx.ip })
        if (o.buyer) await addNotice(tx, o.buyer, { kind: 'learner.refund', title: `ReadTraining asked ${asked.provider} for a refund for you: ${asked.course}`, link: `/account/bookings/${asked.ref}` })
        return { id: asked.id, askedPence: asked.askedPence }
      })
      await afterRefundChange(ctx.db, out.id)
      return out
    }),
})
