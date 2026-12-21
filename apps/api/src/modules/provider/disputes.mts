import { z } from 'zod'

import { sql } from '@readtraining/db'

import { bankReasonWords } from '../../lib/disputeMoney.mjs'
import { addWorkingDays, bankHolidays, subtractWorkingDays } from '../../lib/workingDays.mjs'
import { createTRPCRouter, orgProcedure } from '../../trpc/trpc.mjs'
import { DISPUTE_FACTS, DISPUTE_FROM, moneyOfRow } from '../admin/disputeEmails.mjs'
import { ukToday } from './courses.mjs'

// The provider's Disputes list (M5-21; brief step 5 "a Disputes list"; the architect's plan §5, R2–R4): the finance roles
// (`provider.finance.view`: owner, admin, accounts, assistant; support has none) read their own provider's disputes, newest first, 10 a
// page, by status. Read only: evidence goes to our team by email (Q3). Each row's money words are disputeMoneyOf's (the emails' and the
// order history's too), here with the provider's share; Stripe's fee shows only when it was charged to this provider (C6: off for now).
// Our evidence date is the bank's less 2 working days, and `dueSoon` (red) is worked out here, never by the page (R4). Another
// provider's disputes are never read (orgProcedure scopes it); our staff in the admin have no finance views (STAFF_VIEWS).

const PER_PAGE = 10
const STATUSES = ['all', 'open', 'won', 'lost'] as const
type Row = Parameters<typeof moneyOfRow>[0] & {
  id: string; status: string; amount_pence: number; stripe_dispute_id: string | null; stripe_reason: string | null; stripe_status: string | null; evidence_due: string
  ref: string; course: string; buyer_name: string; payment_ref: string | null; created_at: string; closed_at: string | null; charged: number; total: number
}

export const providerDisputesRouter = createTRPCRouter({
  list: orgProcedure('provider.finance.view')
    .input(z.object({ status: z.enum(STATUSES).default('all'), page: z.number().int().min(1).max(10000).default(1) }))
    .query(async ({ ctx, input }) => {
      const mine = sql`o.provider_id = ${input.organisationId}::uuid`
      const which = input.status === 'all' ? sql`true` : sql`d.status::text = ${input.status}`
      const [[counts], holidays] = await Promise.all([
        ctx.db.execute<{ all: number; open: number; won: number; lost: number }>(sql`
          select count(*)::int "all", count(*) filter (where d.status = 'open')::int open, count(*) filter (where d.status = 'won')::int won,
                 count(*) filter (where d.status = 'lost')::int lost
          from public.disputes d join public.orders o on o.id = d.order_id where ${mine}`),
        bankHolidays(),
      ])
      // past the last page: the last page, as the other lists do (OR-12)
      const page = Math.min(input.page, Math.max(1, Math.ceil(counts[input.status] / PER_PAGE)))
      const rows = await ctx.db.execute<Row>(sql`
        select ${DISPUTE_FACTS}, d.stripe_status, o.buyer_name, d.created_at, d.closed_at,
          (select -coalesce(sum(l.provider_pence), 0) from public.ledger_entries l where l.type = 'charge' and l.dispute_id = d.id)::int charged
        from ${DISPUTE_FROM} where ${mine} and ${which}
        order by d.created_at desc, d.id limit ${PER_PAGE} offset ${(page - 1) * PER_PAGE}`)
      const today = ukToday()
      // red within 2 working days of our evidence date (R4)
      const soon = addWorkingDays(today, 2, holidays.days)
      return {
        counts,
        page,
        perPage: PER_PAGE,
        disputes: rows.map((r) => {
          const evidenceBy = subtractWorkingDays(r.evidence_due, 2, holidays.days)
          const m = moneyOfRow(r)
          return {
            id: r.id,
            ref: r.ref,
            paymentRef: r.payment_ref,
            course: r.course,
            customer: r.buyer_name,
            amountPence: r.amount_pence,
            // the bank's reason in words (lib/disputeMoney.mts); one our team recorded by hand has no Stripe reason
            reason: bankReasonWords(r.stripe_reason),
            status: r.status,
            stripeStep: r.stripe_status,
            fromStripe: r.stripe_dispute_id !== null,
            openedAt: new Date(r.created_at).toISOString(),
            closedAt: r.closed_at && new Date(r.closed_at).toISOString(),
            // our evidence date while open (none asked for on a booking already refunded: a £0 row)
            evidenceBy: r.status === 'open' && r.amount_pence > 0 ? evidenceBy : null,
            evidenceLate: r.status === 'open' && r.amount_pence > 0 && evidenceBy < today,
            dueSoon: r.status === 'open' && r.amount_pence > 0 && evidenceBy <= soon,
            money: m.listWords,
            moneyKey: m.key,
            // Stripe's fee, only when it was charged to this provider (C6)
            feeChargedPence: r.charged > 0 ? r.charged : null,
          }
        }),
      }
    }),
})
