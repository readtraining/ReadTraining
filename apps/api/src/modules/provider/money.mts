import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { sql } from '@readtraining/db'

import { LONDON_DAY, PROVIDER_LEDGER_FROM, TRANSACTION_TYPES, providerLedger, providerLines } from '../../lib/providerMoney.mjs'
import { nextPayoutDay, payoutPeriodEnd } from '../../lib/payoutSchedule.mjs'
import { bankHolidays } from '../../lib/workingDays.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { createTRPCRouter, orgProcedure } from '../../trpc/trpc.mjs'
import { fees } from '../admin/money.mjs'
import { due, dueLines, type DueLine } from '../admin/payouts.mjs'
import { ukToday } from './courses.mjs'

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
const PAYOUTS_PER_PAGE = 10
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

  // ---- M5-24 Payouts: the provider's SENT payouts (T4: a draft can be deleted, so its reference could disappear), newest first, 10 a
  // page; everything not sent yet is one "Being prepared" line, its amount only once approved, never our team's hold reason (H1). The
  // one thing said about a held transfer: the payout account can't receive transfers yet (from the stored account state, never a
  // Stripe call on a page view) ----
  payouts: orgProcedure('provider.finance.view')
    .input(z.object({ page: z.number().int().min(1).max(10000).default(1) }))
    .query(async ({ ctx, input }) => {
      const org = input.organisationId
      const [[s], [prep], [acct]] = await Promise.all([
        ctx.db.execute<{ n: number }>(sql`select count(*)::int n from public.payouts where provider_id = ${org}::uuid and status = 'sent'`),
        ctx.db.execute<{ n: number; approved: number | null; transfer: boolean }>(sql`
          select count(*)::int n, sum(amount_pence) filter (where status = 'approved')::int approved, coalesce(bool_or(kind = 'transfer'), false) transfer
          from public.payouts where provider_id = ${org}::uuid and status <> 'sent'`),
        ctx.db.execute<{ ready: boolean | null }>(sql`select payouts_enabled ready from public.stripe_accounts where organisation_id = ${org}::uuid`),
      ])
      const page = Math.min(input.page, Math.max(1, Math.ceil(s.n / PAYOUTS_PER_PAGE)))
      const rows = await ctx.db.execute<{ ref: string; amount_pence: number; kind: string; period_end: string; sent_at: string; lines: number }>(sql`
        select w.ref, w.amount_pence, w.kind, w.period_end::text, w.sent_at, (select count(*)::int from public.payout_items i where i.payout_id = w.id) lines
        from public.payouts w where w.provider_id = ${org}::uuid and w.status = 'sent' order by w.sent_at desc nulls last, w.ref desc
        limit ${PAYOUTS_PER_PAGE} offset ${(page - 1) * PAYOUTS_PER_PAGE}`)
      const account = !acct ? 'none' : acct.ready ? 'ready' : 'started'
      return {
        page,
        perPage: PAYOUTS_PER_PAGE,
        total: s.n,
        payouts: rows.map((w) => ({ ref: w.ref, amountPence: w.amount_pence, kind: w.kind as 'transfer' | 'recorded', periodEnd: w.period_end, sentAt: new Date(w.sent_at).toISOString(), lines: w.lines })),
        preparing: prep.n > 0 ? { count: prep.n, approvedPence: prep.approved } : null,
        // a payout to send by Stripe transfer waits for the payout account (Settings › Payouts)
        accountNeeded: prep.n > 0 && prep.transfer && account !== 'ready',
      }
    }),

  // One sent payout and the lines inside it (payout_items with their ledger lines), adding up to its amount. Not sent, or another
  // provider's: not found. Never our team's names.
  payout: orgProcedure('provider.finance.view')
    .input(z.object({ ref: z.string().trim().min(1).max(40) }))
    .query(async ({ ctx, input }) => {
      const [w] = await ctx.db.execute<{ id: string; ref: string; amount_pence: number; kind: string; period_end: string; sent_at: string }>(sql`
        select id, ref, amount_pence, kind, period_end::text, sent_at from public.payouts where provider_id = ${input.organisationId}::uuid and ref = ${input.ref} and status = 'sent'`)
      if (!w) throw new TRPCError({ code: 'NOT_FOUND', message: 'That payout wasn’t found.' })
      const lines = await ctx.db.execute<{ id: string; type: string; on_day: string; ref: string | null; course: string | null; earning: number }>(sql`
        select l.id, l.type::text type, to_char(${LONDON_DAY}, 'YYYY-MM-DD') on_day, o.ref, o.course_title course, i.provider_pence earning
        from public.payout_items i join public.ledger_entries l on l.id = i.ledger_entry_id left join public.orders o on o.id = l.order_id
        where i.payout_id = ${w.id}::uuid order by l.at, l.id`)
      return {
        ref: w.ref, amountPence: w.amount_pence, kind: w.kind as 'transfer' | 'recorded', periodEnd: w.period_end, sentAt: new Date(w.sent_at).toISOString(),
        lines: lines.map((l) => ({ id: String(l.id), type: l.type, day: l.on_day, ref: l.ref, course: l.course, earningPence: l.earning })),
        totalPence: lines.reduce((n, l) => n + l.earning, 0),
      }
    }),

  // ---- M5-25 Next payout: how much, when and why (the plan, corrected 21 Dec). The day is the next payout day (Financial settings'
  // day as a working day); the period is THAT payout day's (payoutPeriodEnd(day), never today's: on 29 Jan 2026 the next payout, Mon
  // 2 Mar, pays to 31 Jan). How much: this provider's due() for that period (the run's own rule, one provider), plus its unsent payouts
  // of THAT period not held. Why: what is held back (an open request, a dispute, a refund being checked), what goes in a later payout
  // (with the course's last day), what is carried (a refund's card fee), held and earlier payouts, the payout account (stored state,
  // never a Stripe call). Never a reason our team typed (H1). ----
  next: orgProcedure('provider.finance.view').query(async ({ ctx, input }) => nextPayoutOf(ctx.db, input.organisationId)),
})

type Unsent = { period_end: string; amount_pence: number; status: string; kind: string }
type Kinds = { transfer: { payable: number }; recorded: { payable: number } }

/** The next payout's figures, from the provider's lines and payouts as read (pure: provider/money.test.mts, any chosen day). */
export function nextPayoutFigures(x: { day: string; periodEnd: string; suspended: boolean; account: 'none' | 'started' | 'ready'; due: Kinds | null; lines: DueLine[]; everything: DueLine[]; unsent: Unsent[] }) {
  const { periodEnd, account, suspended, lines, unsent } = x
  // L2: a course finishing INSIDE the period (after today) isn't delivered yet, but this payout pays it once it has run (the run is
  // after the period's end): counted, and listed as such; "a later payout" is only past the period or undated
  const inside = (r: DueLine) => r.last_day !== null && r.last_day <= periodEnd
  // a booking whose money changed after the period end waits with all its lines (payouts.mts DUE, S1): never "finishing" or "later"
  const waiting = new Set(lines.filter((r) => r.later_day && r.ref).map((r) => r.ref as string))
  const soon = lines.filter((r) => !r.delivered && !r.open_case && !r.later_day && inside(r))
  const soonOf = (kind: string) => soon.filter((r) => r.kind === kind).reduce((n, r) => n + r.provider_pence, 0)
  let transferNow = (x.due?.transfer.payable ?? 0) + soonOf('transfer')
  let recordedNow = (x.due?.recorded.payable ?? 0) + soonOf('recorded')
  // bug 5 (the review of d6ed2ad): the run nets one kind's minus against the other's plus (payouts.mts due()); after adding the
  // finishing courses, the same netting again, so the page and the run agree
  if (transferNow < 0 && recordedNow > 0) [recordedNow, transferNow] = [recordedNow + transferNow, 0]
  else if (recordedNow < 0 && transferNow > 0) [transferNow, recordedNow] = [transferNow + recordedNow, 0]
  // L4: a transfer waits while the payout account can't receive one (the run holds that payout): never in "will be paid"
  const ready = account === 'ready'
  const thisPeriod = unsent.filter((w) => w.period_end === periodEnd && w.status !== 'held')
  const thisPeriodOf = (kind: string) => thisPeriod.filter((w) => w.kind === kind).reduce((n, w) => n + w.amount_pence, 0)
  const payable = (ready ? Math.max(0, transferNow) + thisPeriodOf('transfer') : 0) + Math.max(0, recordedNow) + thisPeriodOf('recorded')
  const carried = Math.min(0, transferNow) + Math.min(0, recordedNow)
  const accountHeld = ready ? 0 : Math.max(0, transferNow) + thisPeriodOf('transfer')
  // L3: an unsent payout of ANY other period (an earlier run, or a Full admin's run to another day), not held: being prepared
  const earlier = unsent.filter((w) => w.period_end !== periodEnd && w.status !== 'held')
  // a held payout's reason, worked out (never the words our team typed): the provider suspended, the payout account, or our check
  const heldReasons = [...new Set(unsent.filter((w) => w.status === 'held').map((w) => (suspended ? 'suspended' : w.kind === 'transfer' && !ready ? 'account' : 'checking')))]
  // each booking once, its lines netted (a sale less its refunds), with what it holds or waits for
  const byOrder = <T extends object>(rows: DueLine[], of: (r: DueLine) => T) => {
    const m = new Map<string, { ref: string; course: string; pence: number } & T>()
    for (const r of rows) {
      if (!r.ref) continue
      const had = m.get(r.ref)
      if (had) had.pence += r.provider_pence
      else m.set(r.ref, { ref: r.ref, course: r.course_title ?? '', pence: r.provider_pence, ...of(r) })
    }
    return [...m.values()]
  }
  // bug 4: an open case holds a booking whether its course has finished or finishes inside the period; one finishing later waits
  // in a later payout either way
  // S1 (R6): one changed after the period end is held back too, netted with the lines dated after it (paid together in the next
  // payout), with the day it changed
  const inPeriod = new Set(lines.map((r) => String(r.id)))
  type Reason = 'refund_request' | 'dispute' | 'checking' | 'changed'
  const held = byOrder([...lines.filter((r) => r.later_day || (r.open_case && (r.delivered || inside(r)))), ...x.everything.filter((r) => !inPeriod.has(String(r.id)) && r.ref && waiting.has(r.ref))],
    (r) => ({ reason: (r.refund_open ? 'refund_request' : r.dispute_open ? 'dispute' : r.unrecorded ? 'checking' : 'changed') as Reason, day: r.later_day }))
  const later = byOrder([...lines.filter((r) => !r.delivered && !r.later_day && !inside(r)), ...x.everything.filter((r) => !inPeriod.has(String(r.id)) && !(r.ref && waiting.has(r.ref)))], (r) => ({ lastDay: r.last_day }))
  const finishing = byOrder(soon, (r) => ({ lastDay: r.last_day }))
  // a transfer waiting (to pay now, in this period's run, or approved) while the account can't receive one
  const transferWaiting = transferNow > 0 || unsent.some((w) => w.kind === 'transfer' && w.status !== 'held')
  return {
    day: x.day,
    periodEnd,
    suspended,
    // what goes on that day: payable now plus this period's run already made (not held); nothing while suspended
    willBePaidPence: suspended ? 0 : payable,
    // waiting for the payout account (L4), shown on its own line
    accountHeldPence: suspended ? 0 : accountHeld,
    carriedPence: carried,
    held: held.map((y) => ({ ref: y.ref, course: y.course, reason: y.reason, pence: y.pence, ...(y.reason === 'changed' ? { day: y.day } : {}) })),
    later: later.map((y) => ({ ref: y.ref, course: y.course, lastDay: y.lastDay, pence: y.pence })),
    // in this payout once its course has finished (L2)
    finishing: finishing.map((y) => ({ ref: y.ref, course: y.course, lastDay: y.lastDay, pence: y.pence })),
    // payouts of an earlier period still being prepared (T4: no reference; the amount once approved)
    preparing: earlier.length ? { count: earlier.length, approvedPence: earlier.filter((w) => w.status === 'approved').reduce((n, w) => n + w.amount_pence, 0) || null } : null,
    heldPayouts: heldReasons,
    accountNeeded: !suspended && transferWaiting && !ready,
  }
}

/** The next payout for one provider, read on `today` (ukToday() by default; a check can choose another day). */
export async function nextPayoutOf(db: typeof Db, org: string, today = ukToday()) {
  const [f, h] = await Promise.all([fees(db), bankHolidays()])
  const day = nextPayoutDay(today, f.payoutDay, h.days)
  const periodEnd = payoutPeriodEnd(day, f.payoutDay, h.days)
  const [[g], [d], lines, everything, unsent] = await Promise.all([
    db.execute<{ status: string; account: string | null; ready: boolean | null }>(sql`
      select g.status::text status, s.stripe_account_id account, s.payouts_enabled ready from public.organisations g left join public.stripe_accounts s on s.organisation_id = g.id where g.id = ${org}::uuid`),
    due(db, periodEnd, org),
    dueLines(db, periodEnd, org),
    // every line in no payout yet, whenever paid: what isn't in THIS payout goes in a later one (a booking paid after the period's end
    // included, so nothing owed is missing from the page)
    dueLines(db, '9999-12-31', org),
    db.execute<Unsent>(sql`select period_end::text, amount_pence, status::text status, kind from public.payouts where provider_id = ${org}::uuid and status <> 'sent' order by period_end, created_at`),
  ])
  return nextPayoutFigures({ day, periodEnd, suspended: g?.status === 'suspended', account: !g?.account ? 'none' : g.ready ? 'ready' : 'started', due: d ?? null, lines, everything, unsent })
}
