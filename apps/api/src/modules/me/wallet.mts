import { walletOf } from '../../lib/wallet.mjs'
import { createTRPCRouter, protectedProcedure } from '../../trpc/trpc.mjs'

// The signed-in learner's wallet (M4-44; lib/wallet.mts): the balance and every movement (credit from our team, spent on a booking,
// given back), for Account › Wallet and the checkout's "Use my wallet balance". Only their own.
export const walletRouter = createTRPCRouter({
  get: protectedProcedure.query(({ ctx }) => walletOf(ctx.db, ctx.user.id)),
})
