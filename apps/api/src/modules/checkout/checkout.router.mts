import { allowed, firstTry, forgetTry, LIMITS } from '../../lib/rateLimit.mjs'
import { createTRPCRouter, publicProcedure } from '../../trpc/trpc.mjs'
import { couponCode, loadQuote, priceQuote, quoteInput } from './quote.mjs'

// Checkout (Milestone 4). `quote`: what the basket's lines cost now, with the coupon code typed, worked out on the server
// (quote.mts). Anyone may ask, signed in or not (a basket needs no account); it only reads, so nothing is logged, and the API's
// per-IP limit covers it. Coupon codes are counted per connection (couponTries): every code it hasn't tried in the last 10
// minutes counts, right or wrong, before it is looked up, in one step, so requests sent at the same moment can't get past the
// limit, and a right but turned-off code counts the same as a made-up one. Past the limit a new code isn't looked up; the basket
// is still priced, the code saying why it took nothing off. A code already tried is answered again (that tells nothing new).
export const checkoutRouter = createTRPCRouter({
  quote: publicProcedure.input(quoteInput).query(async ({ ctx, input }) => {
    const code = couponCode(input.coupon)
    if (code && (await firstTry('couponTries', ctx.ip, code)) && !(await allowed('couponTries', ctx.ip))) {
      await forgetTry('couponTries', ctx.ip, code)
      const q = priceQuote(input.lines, await loadQuote(ctx.db, input.lines))
      return { ...q, coupon: { code, discountPence: 0, problem: LIMITS.couponTries.message } }
    }
    return priceQuote(input.lines, await loadQuote(ctx.db, input.lines, code), code)
  }),
})
