import { createTRPCRouter, publicProcedure } from '../../trpc/trpc.mjs'
import { quote, quoteInput } from './quote.mjs'

// Checkout (Milestone 4). `quote`: what the basket's lines cost now, worked out on the server (quote.mts). Anyone may ask, signed
// in or not (a basket needs no account); it only reads, so nothing is logged, and the API's per-IP limit covers it.
export const checkoutRouter = createTRPCRouter({
  quote: publicProcedure.input(quoteInput).query(({ ctx, input }) => quote(ctx.db, input.lines)),
})
