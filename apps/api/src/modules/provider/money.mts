import { z } from 'zod'

import { sql } from '@readtraining/db'

import { LONDON_DAY, PROVIDER_LEDGER_FROM, TRANSACTION_TYPES, providerLedger, providerLines } from '../../lib/providerMoney.mjs'
import { createTRPCRouter, orgProcedure } from '../../trpc/trpc.mjs'

// The provider's money pages (Phase 5, M5-22 to M5-25; the plan docs/m5-phase5-plan.md): the finance roles (`provider.finance.view`:
// owner, admin, accounts, assistant) read their own provider's money, never another's, never our team's names or a discount
// Read Training paid. Read only: nothing here writes, and no page view calls Stripe.

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).default('')

// ---- M5-22 All refunds ---------------------------------------------------------------------------------------------------------
// Every money reversal on the provider's bookings, each read ONCE from the ledger (its refund, cancel or dispute line), joined to its
// refund row (refund_id: its status and who started it). A lost £0 dispute writes no ledger line, so it
// isn't listed: nothing came off the earning. The amount given back is the reversal's gross at the full price (a Read Training
// discount is never shown); what it took off the earning is its provider part (more than its share: the card fee isn't given back, M13).
const REFUND_KINDS = ['all', 'refund', 'cancel', 'dispute'] as const
const REFUND_STATUSES = ['all', 'in_progress', 'done'] as const
const REFUNDS_PER_PAGE = 10
// still on its way to the customer: approved and not yet back (to send, or waiting on a dispute), or a refund Stripe failed that our
// team is sorting out ("Refund in progress", the same words as the learner's and the order's, OR-9). A refund approved before refunds
// were automatic (no way back saved, R1) was settled by hand: done.
const IN_PROGRESS = sql.raw(`(r.status = 'failed' or (r.status = 'approved' and r.back_via is not null))`)

export const providerMoneyRouter = createTRPCRouter({
  refunds: orgProcedure('provider.finance.view')
    .input(z.object({ kind: z.enum(REFUND_KINDS).default('all'), status: z.enum(REFUND_STATUSES).default('all'), from: ymd, to: ymd, page: z.number().int().min(1).max(10000).default(1) }))
    .query(async ({ ctx, input }) => {
      // the provider's ledger lines, read the one way (lib/providerMoney.mts), with each reversal's refund row
      const lines = providerLines(input.organisationId, { types: input.kind === 'all' ? ['refund', 'cancel', 'dispute'] : [input.kind], from: input.from, to: input.to })
      const where = input.status === 'in_progress' ? sql`${lines} and ${IN_PROGRESS}` : input.status === 'done' ? sql`${lines} and not coalesce(${IN_PROGRESS}, false)` : lines
      const FROM = sql`${PROVIDER_LEDGER_FROM} left join public.refunds r on r.id = l.refund_id`
      const [sum] = await ctx.db.execute<{ n: number; back: number; off: number }>(sql`
        select count(*)::int n, coalesce(-sum(l.gross_pence), 0)::int back, coalesce(-sum(l.provider_pence), 0)::int off from ${FROM} where ${where}`)
      // past the last page: the last page (OR-12)
      const page = Math.min(input.page, Math.max(1, Math.ceil(sum.n / REFUNDS_PER_PAGE)))
      const rows = await ctx.db.execute<{ id: string; type: string; on_day: string; back: number; off: number; ref: string; course: string; asked_by: string | null; in_progress: boolean | null }>(sql`
        select l.id, l.type::text type, to_char(${LONDON_DAY}, 'YYYY-MM-DD') on_day, (-l.gross_pence)::int back, (-l.provider_pence)::int off, o.ref, o.course_title course,
          r.asked_by::text asked_by, ${IN_PROGRESS} in_progress
        from ${FROM} where ${where} order by l.at desc, l.id desc limit ${REFUNDS_PER_PAGE} offset ${(page - 1) * REFUNDS_PER_PAGE}`)
      return {
        page,
        perPage: REFUNDS_PER_PAGE,
        total: sum.n,
        totals: { backPence: sum.back, earningOffPence: sum.off },
        refunds: rows.map((r) => ({
          id: r.id,
          day: r.on_day,
          ref: r.ref,
          course: r.course,
          // refund, cancellation or lost dispute (its ledger line's type)
          kind: r.type as 'refund' | 'cancel' | 'dispute',
          // who started it: the customer's own request, ReadTraining (our own refund or our Cancel), or the customer's bank (a dispute)
          by: r.type === 'dispute' ? 'bank' : r.asked_by === 'learner' ? 'customer' : 'readtraining',
          backPence: r.back,
          earningOffPence: r.off,
          // where it stands: on its way still, done, or a dispute lost (no refund row)
          status: r.type === 'dispute' ? 'lost' : r.in_progress ? 'in_progress' : 'done',
        })),
      }
    }),

  // ---- M5-23 All transactions: the brief's nine columns (type, gross, card fee, net, marketplace fee, earning, description, reference,
  // date), every ledger line of the provider's once, newest first, 20 a page, by type and day, with the filter's totals ----
  transactions: orgProcedure('provider.finance.view')
    .input(z.object({ type: z.enum(['all', ...TRANSACTION_TYPES]).default('all'), from: ymd, to: ymd, page: z.number().int().min(1).max(10000).default(1) }))
    .query(async ({ ctx, input }) => ({
      perPage: 20,
      ...(await providerLedger(ctx.db, input.organisationId, { types: input.type === 'all' ? undefined : [input.type], from: input.from, to: input.to, page: input.page, per: 20 })),
    })),
})
