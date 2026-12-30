import { TRPCError } from '@trpc/server'

import { can } from '@readtraining/permissions'

import { onlineBooking } from '../../lib/onlineBooking.mjs'
import { orgProcedure, refuse } from '../../trpc/trpc.mjs'
import { handOptions, handOrderInput, handQuote, handQuoteInput, placeHandOrder, type HandQuote } from '../checkout/handOrder.mjs'
import { cancelLink, linkOf, linkRefInput, resendInput, resendLink } from '../checkout/payLink.mjs'

/** Payment links follow the online-booking switch (decision E): off on the live site until launch, even from a direct call. */
export const LINKS_OFF = 'Payment links are coming soon. Until then, give the place free or ask the customer to book on the website.'

// The provider's New order (M5-36 to M5-39, docs/phase-8-build-detail.md): an order taken by phone, through the shared step in
// checkout/handOrder.mts. Only the roles that create orders (owner, admin, support, sales); never ReadTraining staff working in the
// provider's pages (orders.create isn't a staff action) or a provider our team hasn't approved yet (it isn't a view action).
// The money that comes off the provider's share (card fee, commission) and what it receives are shown only to the roles that see the
// provider's money (provider.finance.view), as everywhere else; the others see what the customer pays.

/** The quote as this member may see it: without the fees and earning unless they see the provider's money. */
export const quoteFor = (q: HandQuote, seesMoney: boolean): HandQuote =>
  seesMoney ? q : { ...q, feePence: 0, commissionPence: 0, earningPence: 0, lines: q.lines.map((l) => ({ ...l, feePence: 0, commissionPence: 0, earningPence: 0 })) }

export const newOrderProcedures = {
  // what the New order form offers: the provider's live courses, their dates that can be sold now or are under way, and their
  // self-paced option, each with its places left, price and packages
  options: orgProcedure('provider.orders.create').query(async ({ ctx, input }) => {
    return { courses: await handOptions(ctx.db, input.organisationId), mayFree: can(ctx.actor, 'provider.orders.free', { organisationId: input.organisationId }) }
  }),

  // the order's price, from the database alone (M5-36): what the customer pays and, for the roles that see money, what comes off the
  // provider's share and what it receives (B2). Each course must be the provider's own and live.
  quote: orgProcedure('provider.orders.create')
    .input(handQuoteInput)
    .query(async ({ ctx, input }) => {
      const q = await handQuote(ctx.db, input, input.organisationId)
      return { ...quoteFor(q, can(ctx.actor, 'provider.finance.view', { organisationId: input.organisationId })), seesMoney: can(ctx.actor, 'provider.finance.view', { organisationId: input.organisationId }) }
    }),

  // place it (M5-37): free (owner and admins only, T3) or a payment link (M5-38), through the shared step
  create: orgProcedure('provider.orders.create')
    .input(handOrderInput)
    .mutation(async ({ ctx, input, path }) => {
      if (input.method === 'free' && !can(ctx.actor, 'provider.orders.free', { organisationId: input.organisationId })) await refuse(ctx, 'provider.orders.free', input.organisationId, path)
      if (input.method === 'payment_link' && !onlineBooking()) throw new TRPCError({ code: 'FORBIDDEN', message: LINKS_OFF })
      return placeHandOrder(ctx.db, input, { userId: ctx.user.id, channel: 'provider', organisationId: input.organisationId, ip: ctx.ip })
    }),

  // a payment link the provider sent (M5-38): the link to copy, Resend (same or corrected email) and Cancel; never our team's link on
  // one of its dates (ReadTraining's, which our team handles)
  link: orgProcedure('provider.orders.create')
    .input(linkRefInput)
    .query(({ ctx, input }) => linkOf(ctx.db, input.ref, { userId: ctx.user.id, channel: 'provider', organisationId: input.organisationId, ip: ctx.ip })),
  resendLink: orgProcedure('provider.orders.create')
    .input(resendInput)
    .mutation(async ({ ctx, input }) => {
      if (!onlineBooking()) throw new TRPCError({ code: 'FORBIDDEN', message: LINKS_OFF })
      return resendLink(ctx.db, input, { userId: ctx.user.id, channel: 'provider', organisationId: input.organisationId, ip: ctx.ip })
    }),
  cancelLink: orgProcedure('provider.orders.create')
    .input(linkRefInput)
    .mutation(({ ctx, input }) => cancelLink(ctx.db, input, { userId: ctx.user.id, channel: 'provider', organisationId: input.organisationId, ip: ctx.ip })),
}
