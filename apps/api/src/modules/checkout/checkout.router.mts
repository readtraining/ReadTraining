import { allowed, LIMITS, underLimit } from '../../lib/rateLimit.mjs'
import { createTRPCRouter, publicProcedure } from '../../trpc/trpc.mjs'
import { couponCode, loadQuote, priceQuote, quoteInput } from './quote.mjs'

// Checkout (Milestone 4). `quote`: what the basket's lines cost now, with the coupon code typed, worked out on the server
// (quote.mts). Anyone may ask, signed in or not (a basket needs no account); it only reads, so nothing is logged, and the API's
// per-IP limit covers it. Coupon codes that don't exist are counted per connection (couponTries): once it has tried too many, no
// code is looked up for it until the window passes, a right one included, so guessing codes gains nothing; the basket is still
// priced, the code saying why it took nothing off.
export const checkoutRouter = createTRPCRouter({
  quote: publicProcedure.input(quoteInput).query(async ({ ctx, input }) => {
    const code = couponCode(input.coupon)
    if (code && !(await underLimit('couponTries', ctx.ip))) {
      const q = priceQuote(input.lines, await loadQuote(ctx.db, input.lines))
      return { ...q, coupon: { code, discountPence: 0, problem: LIMITS.couponTries.message } }
    }
    const data = await loadQuote(ctx.db, input.lines, code)
    if (code && !data.coupon) await allowed('couponTries', ctx.ip)
    return priceQuote(input.lines, data, code)
  }),
})
