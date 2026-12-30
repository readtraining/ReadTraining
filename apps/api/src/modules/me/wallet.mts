import { z } from 'zod'

import { sql } from '@readtraining/db'

import { walletOf } from '../../lib/wallet.mjs'
import { createTRPCRouter, protectedProcedure } from '../../trpc/trpc.mjs'
import { endOwnLapsed } from '../checkout/tidy.mjs'

// The signed-in learner's wallet (M4-44; lib/wallet.mts): the balance and every movement (credit from our team, spent on a booking,
// given back), for Account › Wallet and the checkout's "Use my wallet balance". Only their own.
export const walletRouter = createTRPCRouter({
  get: protectedProcedure
    // the checkout's own payment attempt, as the SHA-256 of its key (as the quote takes it, M4-32)
    .input(z.object({ own: z.string().regex(/^[0-9a-f]{64}$/).nullish() }).optional())
    .query(async ({ ctx, input }) => {
      // their bookings whose hold ended with wallet credit on them give it back first (as Pay does), so the balance is right (QA AR-5,
      // F7: at once, their Stripe payment cancelled first)
      await endOwnLapsed(ctx.db, ctx.user.id)
      const wallet = await walletOf(ctx.db, ctx.user.id)
      // the credit held by the checkout's own attempt still being paid (a card declined in it, say): Pay uses it again, resuming that
      // attempt or replacing it (which gives it back first), so the checkout counts it as available instead of hiding the tick box
      // and charging the card in full (QA AR-5)
      let ownHeldPence = 0
      if (input) { // the checkout asks (with its attempt, or none yet in a new tab: then none is held)
        const [h] = await ctx.db.execute<{ held: number }>(sql`
          select coalesce(-sum(w.amount_pence), 0)::int held from public.wallet_entries w join public.payments p on p.id = w.payment_id
          where w.user_id = ${ctx.user.id}::uuid and p.buyer_user_id = ${ctx.user.id}::uuid and p.status = 'pending'
            -- this attempt's only: their other ended bookings were settled above (their credit back, or kept with a payment still
            -- going through, which Pay can't spend either)
            and encode(sha256(convert_to(p.idempotency_key, 'UTF8')), 'hex') = ${input.own ?? ''}`)
        ownHeldPence = Math.max(0, h?.held ?? 0)
      }
      return { ...wallet, ownHeldPence }
    }),
})
