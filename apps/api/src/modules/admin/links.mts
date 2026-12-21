import { TRPCError } from '@trpc/server'

import { onlineBooking } from '../../lib/onlineBooking.mjs'
import { adminProcedure, createTRPCRouter } from '../../trpc/trpc.mjs'
import { handOrderInput, handQuote, handQuoteInput, placeHandOrder } from '../checkout/handOrder.mjs'
import { LINKS_OFF } from '../provider/newOrder.mjs'
import { cancelLink, linkOf, linkRefInput, resendInput, resendLink } from '../checkout/payLink.mjs'

// Our team's payment links (M5-37, M5-38; docs/phase-8-build-detail.md): Admin › Orders › Book for a customer's "Payment link",
// through the same shared step as a provider's New order (checkout/handOrder.mts), channel 'staff'. The course's own price (Q2: one
// rule for what a customer is charged online); a date or a self-paced place (a date to be arranged has no price: invoice or free, on
// admin.orders.book, which is unchanged). Mounted beside admin.orders (admin.router.mts), with the switch that books for a customer.
export const adminLinksRouter = createTRPCRouter({
  // the price, as the form shows it (the fees off the provider's share: our team sees them)
  linkQuote: adminProcedure('admin.orders.book')
    .input(handQuoteInput.pick({ lines: true }))
    .query(({ ctx, input }) => handQuote(ctx.db, { method: 'payment_link', lines: input.lines }, null)),

  // send it: the booking waits for the customer's payment until its deadline
  sendLink: adminProcedure('admin.orders.book')
    .input(handOrderInput.omit({ method: true }))
    .mutation(async ({ ctx, input }) => {
      if (!onlineBooking()) throw new TRPCError({ code: 'FORBIDDEN', message: LINKS_OFF })
      return placeHandOrder(ctx.db, { ...input, method: 'payment_link' }, { userId: ctx.user.id, channel: 'staff', organisationId: null, ip: ctx.ip })
    }),

  // any payment link (ours, or a provider's): the link to copy, Resend and Cancel (M5-38)
  linkOf: adminProcedure('admin.orders.book')
    .input(linkRefInput)
    .query(({ ctx, input }) => linkOf(ctx.db, input.ref, { userId: ctx.user.id, channel: 'staff', organisationId: null, ip: ctx.ip })),
  resendLink: adminProcedure('admin.orders.book')
    .input(resendInput)
    .mutation(async ({ ctx, input }) => {
      if (!onlineBooking()) throw new TRPCError({ code: 'FORBIDDEN', message: LINKS_OFF })
      return resendLink(ctx.db, input, { userId: ctx.user.id, channel: 'staff', organisationId: null, ip: ctx.ip })
    }),
  cancelLink: adminProcedure('admin.orders.book')
    .input(linkRefInput)
    .mutation(({ ctx, input }) => cancelLink(ctx.db, input, { userId: ctx.user.id, channel: 'staff', organisationId: null, ip: ctx.ip })),
})
