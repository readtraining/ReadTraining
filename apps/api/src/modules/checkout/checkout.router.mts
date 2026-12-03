import { allowed, LIMITS, markAnswered, wasAnswered } from '../../lib/rateLimit.mjs'
import { createTRPCRouter, publicProcedure } from '../../trpc/trpc.mjs'
import { couponCode, loadQuote, priceQuote, quoteInput } from './quote.mjs'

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
        const q = priceQuote(input.lines, await loadQuote(ctx.db, input.lines, null, learner))
        return { ...q, coupon: { code, discountPence: 0, problem: LIMITS.couponTries.message, kind: 'limit' as const } }
      }
      await markAnswered('couponTries', ctx.ip, code)
    }
    return priceQuote(input.lines, await loadQuote(ctx.db, input.lines, code, learner), code)
  }),
})
