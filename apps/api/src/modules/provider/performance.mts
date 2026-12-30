import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import { DAYS_REVERSED } from '../../lib/providerMoney.mjs'

import { sql } from '@readtraining/db'
import { can } from '@readtraining/permissions'

import type { db as Db } from '../../lib/db.mjs'
import { PAID } from '../../lib/money.mjs'
import { onUkDays, providerBookings } from '../../lib/providerMoney.mjs'
import { orgProcedure } from '../../trpc/trpc.mjs'

// A provider's performance (M5-34; the brief: "totals for revenue, enrolments and enquiries, with this-month figures and a date range"):
// the totals for a range of UK days (this month to today by default, T6) and for the same number of days just before it. Read only.
// - revenue: the full price of the bookings made in the range, less what was given back on them (never less a discount Read Training
//   paid: R7-1). A refund comes off the day its booking was made, so a past month can go down;
// - enrolments: the places on bookings still held (paid or part refunded), as every count of places;
// - enquiries: the ones it holds that were sent in the range (M5-28), and how many of them it marked as won;
// - earning: its share of the revenue, only for the roles that view finance: for anyone else it isn't in the answer at all.

export const MAX_DAYS = 366

const DAY_MS = 86_400_000
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`)
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10)
/** Today in the UK, as YYYY-MM-DD. */
export const ukToday = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: 'Europe/London' })

export type Range = { from: string; to: string }
/**
 * The days asked for (none: this month to today) and the same number of days just before them, or why not, in words. A last day after
 * today is today: nothing is booked in the future, and empty days would only stretch the period it is compared with.
 */
export function rangeOf(asked: { from?: string; to?: string }, today: string): { range: Range; before: Range } | { problem: string } {
  const from = asked.from ?? `${(asked.to ?? today).slice(0, 8)}01`
  if (asked.to && from > asked.to) return { problem: DAYS_REVERSED }
  if (from > today) return { problem: 'The first day can’t be after today.' }
  const to = !asked.to || asked.to > today ? today : asked.to
  const days = Math.round((ms(to) - ms(from)) / DAY_MS) + 1
  if (days > MAX_DAYS) return { problem: 'Choose up to a year.' }
  return { range: { from, to }, before: { from: dayOf(ms(from) - days * DAY_MS), to: dayOf(ms(from) - DAY_MS) } }
}

type Totals = { revenuePence: number; enrolments: number; enquiries: number; enquiriesWon: number; earningPence?: number }

async function totalsFor(db: Pick<typeof Db, 'execute'>, organisationId: string, { from, to }: Range, finance: boolean): Promise<Totals> {
  const held = sql.raw(`(${PAID.map((s) => `'${s}'`).join(', ')})`)
  // whole pence, summed by the database (sums come back as text: too big for an integer type, never for a number here)
  const [t] = await db.execute<{ revenue: string; earning: string; enrolments: string; enquiries: string; won: string }>(sql`
    with b as (${providerBookings(organisationId, from, to)}),
    e as (select status from public.enquiries where provider_id = ${organisationId}::uuid and ${onUkDays(sql.raw('created_at'), from, to)})
    select (select coalesce(sum(gross_pence), 0) from b)::text revenue, (select coalesce(sum(provider_pence), 0) from b)::text earning,
      (select coalesce(sum(quantity) filter (where status in ${held}), 0) from b)::text enrolments,
      (select count(*) from e)::text enquiries, (select count(*) filter (where status = 'won') from e)::text won`)
  return {
    revenuePence: Number(t.revenue),
    enrolments: Number(t.enrolments),
    enquiries: Number(t.enquiries),
    enquiriesWon: Number(t.won),
    ...(finance ? { earningPence: Number(t.earning) } : {}),
  }
}

const day = z.string().refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(ms(v)) && dayOf(ms(v)) === v, 'Choose a real day.')

export const providerPerformance = orgProcedure('provider.performance.view')
  .input(z.object({ from: day.optional(), to: day.optional() }))
  .query(async ({ ctx, input }) => {
    const r = rangeOf(input, ukToday())
    if ('problem' in r) throw new TRPCError({ code: 'BAD_REQUEST', message: r.problem })
    const finance = can(ctx.actor, 'provider.finance.view', { organisationId: input.organisationId })
    const [totals, previous] = await Promise.all([totalsFor(ctx.db, input.organisationId, r.range, finance), totalsFor(ctx.db, input.organisationId, r.before, finance)])
    return { ...r, totals, previous }
  })
