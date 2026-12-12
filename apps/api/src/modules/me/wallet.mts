import { z } from 'zod'

import { sql } from '@readtraining/db'

import { walletOf } from '../../lib/wallet.mjs'
import { createTRPCRouter, protectedProcedure } from '../../trpc/trpc.mjs'
import { endOwnLapsed } from '../checkout/holds.mjs'
import { GRACE_MINUTES } from '../checkout/tidy.mjs'

// The signed-in learner's wallet (M4-44; lib/wallet.mts): the balance and every movement (credit from our team, spent on a booking,
// given back), for Account › Wallet and the checkout's "Use my wallet balance". Only their own.
export const walletRouter = createTRPCRouter({
  get: protectedProcedure
    // the checkout's own payment attempt, as the SHA-256 of its key (as the quote takes it, M4-32)
    .input(z.object({ own: z.string().regex(/^[0-9a-f]{64}$/).nullish() }).optional())
    .query(async ({ ctx, input }) => {
      // their bookings whose hold ended with wallet credit on them give it back first (as Pay does), so the balance is right (QA AR-5)
      await endOwnLapsed(ctx.db, ctx.user.id, GRACE_MINUTES)
      const wallet = await walletOf(ctx.db, ctx.user.id)
      // the credit held by the checkout's own attempt still being paid (a card declined in it, say): Pay uses it again, resuming that
      // attempt or replacing it (which gives it back first), so the checkout counts it as available instead of hiding the tick box
      // and charging the card in full (QA AR-5)
      let ownHeldPence = 0
      if (input) { // the checkout asks (with its attempt, or none yet in a new tab: then only the lapsed ones count)
        const [h] = await ctx.db.execute<{ held: number }>(sql`
          select coalesce(-sum(w.amount_pence), 0)::int held from public.wallet_entries w join public.payments p on p.id = w.payment_id
          where w.user_id = ${ctx.user.id}::uuid and p.buyer_user_id = ${ctx.user.id}::uuid and p.status = 'pending'
            -- this attempt's, held or not, and any of theirs whose hold has ended (still in the tidy-up's grace hour): Pay frees
            -- those first (endOwnLapsed with no grace), so the credit is theirs to use again (QA B2-2)
            and (p.hold_expires_at <= now() or encode(sha256(convert_to(p.idempotency_key, 'UTF8')), 'hex') = ${input.own ?? ''})`)
        ownHeldPence = Math.max(0, h?.held ?? 0)
      }
      return { ...wallet, ownHeldPence }
    }),
})
