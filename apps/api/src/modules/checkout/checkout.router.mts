import { TRPCError } from '@trpc/server'

import { onlineBooking } from '../../lib/onlineBooking.mjs'
import { allowed, LIMITS, markAnswered, wasAnswered } from '../../lib/rateLimit.mjs'
import { checkoutProcedure, choiceProcedure, createTRPCRouter, payLinkProcedure, publicProcedure } from '../../trpc/trpc.mjs'
import { z } from 'zod'
import { choiceInput, choiceOrder, choiceView, moveCancelledDate, refundCancelledDate } from './dateChoice.mjs'
import { couponCode, loadQuote, priceQuote, quoteInput } from './quote.mjs'
import { passwordLink } from './account.mjs'
import { bookingFor, bookingInput, loadBooking, settleLapsed } from './booking.mjs'
import { startCheckout, startInput } from './start.mjs'
import { payLinkInput, payLinkLearnersInput, payLinkStart, payLinkView, saveLinkLearners } from './payLink.mjs'

// payment links follow the online-booking switch (decision E): the pay page refuses while it is off
const LINKS_OFF = 'Paying by link is coming soon. Contact whoever sent you the link to arrange your booking.'
const linksOn = () => {
  if (!onlineBooking()) throw new TRPCError({ code: 'FORBIDDEN', message: LINKS_OFF })
}

// Checkout (Milestone 4). `quote`: what the basket's lines cost now, with the coupon code typed, worked out on the server
// (quote.mts). Anyone may ask, signed in or not (a basket needs no account); it reads prices (only a signed-in learner's Skill Saver
// level is written, the first time they reach it, and logged: lib/skillSaver.mts), and the API's
// per-IP limit covers it. Coupon codes are counted per connection (couponTries, 20 in 10 minutes): a code is looked up only when
// this request was counted and allowed (the count is one atomic step), or the same code was allowed before; nothing else gets an
// answer. So requests sent at the same moment, or the same code sent twice at once, can't get past the limit (each copy is
// counted), and a turned-off code counts the same as a made-up one. A refused code leaves no mark and is refused again. Past the
// limit the basket is still priced, the code saying why it took nothing off.
// Skill Saver: a signed-in learner whose session is still live gets their level's discount (lib/skillSaver.mts); a token for a
// session that has ended, or a closed or banned account, is priced as signed out.
export const checkoutRouter = createTRPCRouter({
  quote: publicProcedure.input(quoteInput).query(async ({ ctx, input }) => {
    const code = couponCode(input.coupon)
    const learner = ctx.user && (await ctx.loadIdentity()).live ? ctx.user.id : null
    if (code && !(await wasAnswered('couponTries', ctx.ip, code))) {
      if (!(await allowed('couponTries', ctx.ip))) {
        const q = priceQuote(input.lines, await loadQuote(ctx.db, input.lines, null, learner, input.own ?? null))
        return { ...q, coupon: { code, discountPence: 0, problem: LIMITS.couponTries.message, kind: 'limit' as const } }
      }
      await markAnswered('couponTries', ctx.ip, code)
    }
    return priceQuote(input.lines, await loadQuote(ctx.db, input.lines, code, learner, input.own ?? null), code)
  }),

  // Pay pressed (M4-26, start.mts): the booking saved, its places held 15 minutes, and Stripe's payment for what the card pays (its
  // client secret, for the browser to confirm). Anyone may book, signed in or not (plan B2); a signed-in learner with a live session
  // books as themselves (their Skill Saver level, wallet and account email). The bot check and its own limit (checkoutProcedure).
  start: checkoutProcedure.input(startInput).mutation(async ({ ctx, input }) => {
    // the live site takes no online booking until launch (M4-27, lib/onlineBooking.mts), even from a direct call
    if (!onlineBooking()) throw new TRPCError({ code: 'FORBIDDEN', message: 'Online booking is coming soon. To book a place now, call us or email us and we’ll arrange it for you.' })
    const learner = ctx.user && (await ctx.loadIdentity()).live ? ctx.user : null
    return startCheckout(ctx.db, input, { userId: learner?.id ?? null, email: learner?.email ?? null, ip: ctx.ip })
  }),

  // A booking for its confirmation page (M4-33/34, booking.mts): its state (confirming, confirmed, not completed, refunded), courses,
  // learners and totals, for the signed-in buyer or whoever holds its view code; anyone else is told it isn't found. Never cached
  // (index.mts marks it private, no-store, signed in or not).
  booking: publicProcedure.input(bookingInput).query(async ({ ctx, input }) => {
    const buyer = ctx.user && (await ctx.loadIdentity()).live ? ctx.user.id : null
    return loadBooking(ctx.db, input, buyer)
  }),

  // A lapsed booking settled now, asked by its page (booking.mts settleLapsed, F5): only with its view code, and at most once a minute
  // per booking whoever asks
  settle: publicProcedure.input(bookingInput).mutation(async ({ ctx, input }) => {
    const booking = await bookingFor(ctx.db, input, null)
    await settleLapsed(ctx.db, booking.id)
    return { ok: true }
  }),

  // A payment link's pay page (M5-38, payLink.mts): the booking for whoever holds its pay code (anyone else: not found); filling in the
  // learners left for the customer, and Pay (Stripe's card payment), each with the bot check and its own limit. Never cached.
  // A cancelled date's choice page (M5-41, dateChoice.mts): the booking for whoever holds its choice code (an HMAC of the order with a
  // server-only secret; anyone else: not found), and the full refund. A guest can use it. Its own limit; the refund with the bot check.
  dateChoice: createTRPCRouter({
    view: publicProcedure.input(choiceInput).query(async ({ ctx, input }) => {
      if (!(await allowed('dateChoice', ctx.ip))) throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: LIMITS.dateChoice.message })
      return choiceView(ctx.db, await choiceOrder(ctx.db, input))
    }),
    refund: choiceProcedure.input(choiceInput).mutation(async ({ ctx, input }) => {
      const id = await choiceOrder(ctx.db, input)
      await refundCancelledDate(ctx.db, id, { kind: 'buyer' })
      return choiceView(ctx.db, id)
    }),
    // another date instead (M5-42): one of the dates the view offered, checked again under the locks
    move: choiceProcedure.input(choiceInput.extend({ cohortId: z.string().uuid() })).mutation(async ({ ctx, input }) => {
      const id = await choiceOrder(ctx.db, input)
      await moveCancelledDate(ctx.db, id, input.cohortId, { kind: 'buyer' })
      return choiceView(ctx.db, id)
    }),
  }),

  payLink: createTRPCRouter({
    view: publicProcedure.input(payLinkInput).query(({ ctx, input }) => {
      linksOn()
      return payLinkView(ctx.db, input)
    }),
    learners: payLinkProcedure.input(payLinkLearnersInput).mutation(({ ctx, input }) => {
      linksOn()
      return saveLinkLearners(ctx.db, input)
    }),
    pay: payLinkProcedure.input(payLinkInput).mutation(({ ctx, input }) => {
      linksOn()
      return payLinkStart(ctx.db, input)
    }),
  }),

  // "Set your password" on a booking made without signing in (M4-55, account.mts): a one-use sign-in link emailed to the booking's
  // own address, never shown here. Only for whoever may see the booking (its view code); a few an hour per connection.
  passwordLink: publicProcedure.input(bookingInput).mutation(async ({ ctx, input }) => {
    const booking = await bookingFor(ctx.db, input, null)
    if (!(await allowed('bookingPassword', ctx.ip))) throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: LIMITS.bookingPassword.message })
    return passwordLink(ctx.db, booking.id)
  }),
})
