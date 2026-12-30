import { TRPCError } from '@trpc/server'
import type Stripe from 'stripe'
import { z } from 'zod'

import { ledgerEntries, organisations, payouts, platformSettings, sql } from '@readtraining/db'
import { can } from '@readtraining/permissions'

import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { orderBy, paging, total, window } from '../../lib/paging.mjs'
import { adminProcedure, createTRPCRouter, refuse } from '../../trpc/trpc.mjs'
import { DEFAULT_FEES, FEES_KEY, fees, newRef } from './money.mjs'
import { CANCELLED_DATE_FEE } from '../../lib/cancelledDateFee.mjs'
import { DISPUTE_FEE } from '../../lib/disputes.mjs'
import { requireStripe } from '../../lib/stripe.mjs'
import { refreshPayoutAccounts, syncStripeAccount } from '../provider/payouts.mjs'
import { ukToday } from '../provider/courses.mjs'
import { latestDuePeriod, nextPayoutDay, payoutDayOf, payoutPeriodEnd } from '../../lib/payoutSchedule.mjs'
import { notifyAdmins } from '../../lib/notify.mjs'
import { afterPayoutSent, payoutSentBell } from './payoutEmails.mjs'
import { bankHolidays } from '../../lib/workingDays.mjs'
import { refundIsOpen, disputeOpenOn } from '../../lib/refundOpen.mjs'
import { unrecordedOn } from '../../lib/unrecordedRefund.mjs'
import { errorKind } from '../../lib/stripeErrors.mjs'

// Payouts, the ledger and the fee settings (Part B, B4; M4-47). A payout run pays each provider for what has been delivered: each
// ledger entry (a booking's purchase, a refund, cancellation or lost dispute on it, an adjustment or a charge) goes into one payout
// once (payout_items), when its booking's course was delivered by the run's day (a date's last day passed; a self-paced course 14
// days after it was bought, plan M10) or the booking is over (refunded or cancelled), and no refund request or dispute is open on
// it (plan M12: those wait; there is no other reserve). A negative total (a refund's card fee comes off the provider's share, M13)
// makes no payout: it is taken off the next one. Each provider gets up to two payouts a run:
// - transfer: its online bookings' share (and adjustments, once it has a payout account), sent as a Stripe transfer to its
//   Connect account (M4-46), only when Stripe says the account can be sent transfers; held with the reason until then;
// - recorded: staff bookings' share (paid outside the platform: invoices, payment links), recorded here as before.
// An admin with the approve-payouts switch (the Full preset; never its maker, except the super admin) approves each payout; a transfer is then sent with Stripe (one transfer however often it is
// pressed: Stripe's idempotency key is the payout's own), a recorded one marked as sent; either writes the "payout" ledger entry.
// Payouts can be held with a reason and released. Adjustments and charges put a correction on a provider's balance (the
// "adjustments" switch). The ledger itself never changes (append-only).

const fieldError = (field: string, message: string) => new TRPCError({ code: 'BAD_REQUEST', message, cause: Object.assign(new Error(message), { field }) })
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date, like 2026-11-30.')
const endOf = (d: string) => sql`((${d}::date + 1)::timestamp at time zone 'Europe/London')`
const who = (alias: string) => sql.raw(`(select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from public.profiles p where p.id = ${alias})`)
const p = (n: number) => n / 100

type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]
type Kind = 'transfer' | 'recorded'
const KINDS: Kind[] = ['transfer', 'recorded']

// The ledger entries not paid out yet, up to the end of `periodEnd`, each with its provider, the kind of payout it belongs to, and
// whether it is delivered (its course delivered, or the booking over) and has a refund request or dispute open on its booking. A
// course is delivered once its last day has passed (plan M10): by the run's day, never on that day itself (QA: a run up to today
// paid a course still running today). A self-paced place 14 days after it was bought; a "date to be arranged" booking only once it
// is given a date that has passed (decided 10 Dec), so a provider is never paid for training not given.
// why a booking's lines wait (M5-25 says each): an open refund request, an open dispute (a £0 one too), or a refund made in Stripe not
// recorded yet on its payment (the impact map row, lib/unrecordedRefund.mts).
// And money that changed after the period end (system review S1 and the architect's R3, the user 30 Dec): a booking with any ledger line
// other than a payout dated after `periodEnd` (a refund, cancellation, lost dispute or credit made since, delivered course or not) waits
// with all its lines, so a run never pays a booking's sale while what was given back on it waits for the next run; the run whose period
// holds that line pays them together, netted. `later_day`: that line's UK day (the first, when several), null when there is none.
const REFUND_OPEN = sql`exists (select 1 from public.refunds r where r.order_id = l.order_id and ${refundIsOpen('r')})`
const DUE = (periodEnd: string, providerId?: string) => sql`
  select l.id, l.provider_id, l.provider_pence, o.ref, o.course_title,
    (l.order_id is not null and ${REFUND_OPEN}) refund_open,
    (l.order_id is not null and ${disputeOpenOn('l.order_id')}) dispute_open,
    (l.order_id is not null and ${unrecordedOn('l.order_id')}) unrecorded,
    (select ((min(lx.at) at time zone 'Europe/London')::date)::text from ${ledgerEntries} lx
      where l.order_id is not null and lx.order_id = l.order_id and lx.type <> 'payout' and lx.at >= ${endOf(periodEnd)}) later_day,
    -- the course's last day, as delivered reads it (null: a date to be arranged)
    (case when o.cohort_id is not null then (select k.ends_on from public.cohorts k where k.id = o.cohort_id and k.cancelled_at is null)
          when o.starts_on is not null then o.starts_on
          when o.self_paced then (o.created_at at time zone 'Europe/London')::date + 13 end)::text last_day,
    (case when l.order_id is null then (case when exists (select 1 from public.stripe_accounts s where s.organisation_id = l.provider_id) then 'transfer' else 'recorded' end)
          -- where the money is, not who booked it (M5-47, A4): Stripe holds a payment link's money too, so payment_id, never channel
          when o.payment_id is not null then 'transfer' else 'recorded' end) kind,
    (l.order_id is not null and (${REFUND_OPEN} or ${disputeOpenOn('l.order_id')} or ${unrecordedOn('l.order_id')})) open_case,
    (l.order_id is null or o.status in ('refunded', 'cancelled')
      or coalesce(case when o.cohort_id is not null then (select case when k.cancelled_at is null then k.ends_on end from public.cohorts k where k.id = o.cohort_id)
                       when o.starts_on is not null then o.starts_on
                       -- a self-paced place counts 14 days after purchase (plan M10): on day 14, so its "last day" is day 13
                       when o.self_paced then (o.created_at at time zone 'Europe/London')::date + 13 end, 'infinity'::date)
          <= least(${periodEnd}::date, (now() at time zone 'Europe/London')::date - 1)) delivered
  from ${ledgerEntries} l left join public.orders o on o.id = l.order_id
  where l.type <> 'payout' and l.at < ${endOf(periodEnd)}
    ${providerId ? sql`and l.provider_id = ${providerId}::uuid` : sql``}
    and not exists (select 1 from public.payout_items i where i.ledger_entry_id = l.id)`

type Due = { payable: number; held: number; later: number; entries: { id: number; pence: number }[] }
// What each provider can be paid up to `periodEnd`, by kind: payable now, held back (an open case), not delivered yet
export type DueLine = { id: number; provider_id: string; provider_pence: number; kind: Kind; open_case: boolean; delivered: boolean; ref: string | null; course_title: string | null; refund_open: boolean; dispute_open: boolean; unrecorded: boolean; last_day: string | null; later_day: string | null }
/** The lines of what is due up to `periodEnd` (one provider's with `providerId`): the provider's Next payout reads them (M5-25) */
export const dueLines = (db: typeof Db | Tx, periodEnd: string, providerId?: string) => db.execute<DueLine>(DUE(periodEnd, providerId))
export async function due(db: typeof Db | Tx, periodEnd: string, providerId?: string) {
  const rows = await dueLines(db, periodEnd, providerId)
  const orgs = await db.execute<{ id: string; name: string; slug: string; status: string; account: string | null; account_ready: boolean | null; waiting: number }>(sql`
    select g.id, g.name, g.slug, g.status, s.stripe_account_id account, s.payouts_enabled account_ready,
      (select coalesce(sum(amount_pence), 0) from ${payouts} w where w.provider_id = g.id and w.status <> 'sent')::int waiting
    from ${organisations} g left join public.stripe_accounts s on s.organisation_id = g.id
    where g.type = 'provider' and exists (select 1 from ${ledgerEntries} l where l.provider_id = g.id)
      ${providerId ? sql`and g.id = ${providerId}::uuid` : sql``}
    order by g.name`)
  const empty = (): Due => ({ payable: 0, held: 0, later: 0, entries: [] })
  const by = new Map(orgs.map((g) => [g.id, { ...g, transfer: empty(), recorded: empty() }]))
  for (const r of rows) {
    const d = by.get(r.provider_id)?.[r.kind]
    if (!d) continue
    // a booking whose money changed after the period end waits with all its lines (S1): held back, never "not delivered yet" (R6)
    if (r.later_day) d.held += r.provider_pence
    else if (!r.delivered) d.later += r.provider_pence
    else if (r.open_case) d.held += r.provider_pence
    else (d.payable += r.provider_pence), d.entries.push({ id: Number(r.id), pence: r.provider_pence })
  }
  // A provider owing on one kind (a refund's card fee on its online bookings, plan M13) and owed on the other: what it owes comes
  // off the other payout, so it is never paid in full while a minus waits for ever on a kind that may have no more bookings (QA)
  for (const g of by.values()) {
    const pair = g.transfer.payable < 0 && g.recorded.payable > 0 ? [g.transfer, g.recorded] : g.recorded.payable < 0 && g.transfer.payable > 0 ? [g.recorded, g.transfer] : null
    if (!pair) continue
    const [minus, plus] = pair
    plus.payable += minus.payable
    plus.entries.push(...minus.entries)
    minus.payable = 0
    minus.entries = []
  }
  return [...by.values()]
}
// the payout account's state as payouts read it
const accountOf = (g: { account: string | null; account_ready: boolean | null }) => (!g.account ? 'none' : g.account_ready ? 'ready' : 'started')

// A booking in this payout with a refund request or dispute open (plan M12: it waits until that is decided), or none
// a booking with a case still open: a refund request, a dispute, or a refund made in Stripe not recorded yet (ONE rule for the run's
// holding back and the send's and release's refusal)
const caseOpenOn = (o: string) => sql`(exists (select 1 from public.refunds r where r.order_id = ${sql.raw(o)}.id and ${refundIsOpen('r')})
      or ${disputeOpenOn(`${o}.id`)} or ${unrecordedOn(`${o}.id`)})`
const OPEN_CASE = (payoutId: string) => sql`
  select o.ref from public.payout_items i join ${ledgerEntries} l on l.id = i.ledger_entry_id join public.orders o on o.id = l.order_id
  where i.payout_id = ${payoutId}::uuid and ${caseOpenOn('o')}
  limit 1`

const refuseOpenCase = async (db: typeof Db | Tx, payoutId: string) => {
  const [c] = await db.execute<{ ref: string }>(OPEN_CASE(payoutId))
  if (c) throw new TRPCError({ code: 'BAD_REQUEST', message: `${c.ref} in this payout has a refund awaiting approval, an open dispute, or a refund made in Stripe not recorded yet. Decide or record it first: the booking then goes into a later payout.` })
}

/** A refund request or dispute was just opened on `order` (plan M12: only that booking waits). Every payout not sent yet that pays
 * it lets go of its lines and pays the rest: lowered by them (back to waiting for approval if it was approved, as its amount
 * changed), or withdrawn when nothing would be left. The booking goes into a later payout once its case is decided.
 * Called inside the transaction that opens the case (QA AR-6: a drafted or approved payout was still sent after a case opened). */
// `actor.userId` null: Stripe told us (a dispute from Stripe's webhook), logged as the system
export async function takeOutOfPayouts(tx: Tx, order: { id: string; ref: string }, actor: { userId: string | null; ip: string | null }, what: 'refund' | 'dispute' | 'cancel') {
  const ids = await tx.execute<{ id: string }>(sql`
    select distinct i.payout_id id from public.payout_items i join ${ledgerEntries} l on l.id = i.ledger_entry_id join ${payouts} w on w.id = i.payout_id
    where l.order_id = ${order.id}::uuid and w.status <> 'sent' and w.sending_at is null order by 1`)
  for (const { id } of ids) {
    const w = await lockPayout(tx, id)
    // sent, or being sent with Stripe (architecture review M1): its money may already be on its way, so it is left as it is; what is
    // given back comes off the next payout, as for one already sent
    if (w.status === 'sent' || w.sending_at) continue
    const [{ out }] = await tx.execute<{ out: number }>(sql`
      select coalesce(sum(i.provider_pence), 0)::int out from public.payout_items i join ${ledgerEntries} l on l.id = i.ledger_entry_id
      where i.payout_id = ${w.id}::uuid and l.order_id = ${order.id}::uuid`)
    const left = w.amount_pence - out
    const why = what === 'refund' ? `A refund was started on ${order.ref}` : what === 'dispute' ? `A dispute was opened on ${order.ref}` : `${order.ref} was cancelled`
    // when the booking was all an unsent payout held, the payout is withdrawn, so it can never pay for money that may go back: a
    // cancelled booking's purchase and its cancellation, both unpaid again, cancel each other out in the next run (QA, 15 Dec 2026); a
    // refund request's or dispute's booking goes back to waiting, and the next run keeps it back while its case is open (caseOpenOn) and
    // pays what is left once it is decided. Never held with its amount and approval kept (outside review #4, 1: released, it went back
    // to approved and paid the provider's whole share of a booking refunded in full)
    if (left <= 0) {
      await tx.execute(sql`delete from public.payout_items where payout_id = ${w.id}::uuid`)
      await tx.execute(sql`delete from ${payouts} where id = ${w.id}::uuid`)
      await logActivity(tx, { actorUserId: actor.userId, actorIdentity: actor.userId ? 'admin' : 'system', organisationId: w.provider_id, action: 'admin.payout_withdrawn', targetType: 'payout', targetId: w.ref, metadata: { pounds: (w.amount_pence / 100).toFixed(2), order: order.ref, reason: why }, ip: actor.ip })
    } else {
      // its amount changed, so any approval goes, a held one's too (released, it waits for a Full admin again); a cancelled
      // booking's share isn't held back (nothing is waiting on it)
      const wasApproved = Boolean(w.approved_by)
      await tx.execute(sql`delete from public.payout_items i using ${ledgerEntries} l where i.payout_id = ${w.id}::uuid and l.id = i.ledger_entry_id and l.order_id = ${order.id}::uuid`)
      await tx.execute(sql`update ${payouts} set amount_pence = ${left}, held_back_pence = held_back_pence + ${what === 'cancel' ? 0 : Math.max(out, 0)},
        status = (case when status = 'approved' then 'draft' else status end), approved_by = null, approved_at = null
        where id = ${w.id}::uuid`)
      await logActivity(tx, { actorUserId: actor.userId, actorIdentity: actor.userId ? 'admin' : 'system', organisationId: w.provider_id, action: 'admin.payout_reduced', targetType: 'payout', targetId: w.ref, metadata: { from: (w.amount_pence / 100).toFixed(2), to: (left / 100).toFixed(2), order: order.ref, reason: why, ...(wasApproved ? { approval: 'needed again' } : {}) }, ip: actor.ip })
    }
  }
}

const STATUS = ['draft', 'approved', 'held', 'sent'] as const
type PayoutRow = { id: string; ref: string; provider_id: string; status: string; created_by: string | null; approved_by: string | null; amount_pence: number; kind: Kind; sending_at: string | null }
const lockPayout = async (tx: Tx, id: string) => {
  const [row] = await tx.execute<PayoutRow>(sql`select id, ref, provider_id, status, created_by, approved_by, amount_pence, kind, sending_at from ${payouts} where id = ${id}::uuid for update`)
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'That payout no longer exists.' })
  return row
}

// A suspended provider's payouts (system review S7, 30 Dec): suspending holds the ones made (admin/providers.mts), and approve,
// release, mark as sent and send refuse while it isn't active. Read after the payout's lock and without locking the provider, so it never
// waits crosswise with a suspension (which locks the provider, then its payouts).
export const PROVIDER_SUSPENDED = 'The provider is suspended.'
// the words for a provider that isn't active: suspended (the usual case), or not approved at all (never paid)
const notActive = (status: string | null) => new TRPCError({ code: 'BAD_REQUEST', message: status === 'suspended' ? 'This provider is suspended. Reinstate them first.' : 'This provider isn’t approved, so its payouts can’t be paid.' })
const providerStatus = async (db: typeof Db | Tx, providerId: string) => {
  const [g] = await db.execute<{ status: string }>(sql`select status::text status from ${organisations} where id = ${providerId}::uuid`)
  return g?.status ?? null
}
const refuseUnlessActive = async (db: typeof Db | Tx, providerId: string) => {
  const status = await providerStatus(db, providerId)
  if (status !== 'active') throw notActive(status)
}

// ---- the run (M5-26: one function for our admin's run by hand and the daily job's scheduled run) ------------------------------------
const MARKER = 'payout.run_made'
const markerOf = (db: typeof Db | Tx, periodEnd: string) => db.execute(sql`select 1 from public.activity_log where action = ${MARKER} and target_type = 'payout_period' and target_id = ${periodEnd} limit 1`)

/** Drafts the payouts due up to `periodEnd` (never approves or sends: D5). `by` null: the daily job, logged as the system. `marker`: this
 *  run is the period's own (the usual period, on or after its payout day): it writes `payout.run_made` in the same transaction, and a
 *  run that finds the marker already there (the job after an admin's run, or two at once) makes nothing. Under the run's lock, so two
 *  runs at once go one after the other and the second finds the lines taken. */
export async function makePayoutRun(db: typeof Db, o: { periodEnd: string; by: string | null; identity: 'admin' | 'system'; ip: string | null; reason: string | null; marker: boolean }) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('readtraining.payouts.run'))`)
    // checked again under the lock: the job and an admin at the same moment make one run for the period
    if (o.marker && o.identity === 'system' && (await markerOf(tx, o.periodEnd)).length) return { created: 0, totalPence: 0, held: 0, already: true }
    let created = 0
    let totalPence = 0
    let held = 0
    for (const r of await due(tx, o.periodEnd)) {
      if (r.status === 'rejected') continue
      for (const kind of KINDS) {
        const d = r[kind]
        if (d.payable <= 0) continue
        const hold = r.status === 'suspended' ? PROVIDER_SUSPENDED : kind === 'transfer' && !r.account_ready ? (r.account ? 'The provider hasn’t finished setting up payouts with Stripe yet.' : 'The provider hasn’t set up payouts yet (Settings › Payouts).') : null
        const ref = await newRef(tx, 'PO')
        const [w] = await tx.insert(payouts).values({ ref, providerId: r.id, periodEnd: o.periodEnd, amountPence: d.payable, heldBackPence: Math.max(0, d.held), kind, createdBy: o.by, status: hold ? 'held' : 'draft', holdReason: hold }).returning({ id: payouts.id })
        await tx.execute(sql`
          insert into public.payout_items (payout_id, ledger_entry_id, provider_pence)
          select ${w.id}::uuid, e.id, e.pence from unnest(${`{${d.entries.map((e) => e.id).join(',')}}`}::bigint[], ${`{${d.entries.map((e) => e.pence).join(',')}}`}::int[]) as e(id, pence)`)
        await logActivity(tx, { actorUserId: o.by, actorIdentity: o.identity, organisationId: r.id, action: 'admin.payout_created', targetType: 'payout', targetId: ref, metadata: { pounds: (d.payable / 100).toFixed(2), kind, entries: d.entries.length, ...(hold ? { held: hold } : {}), ...(o.reason ? { upTo: o.periodEnd, reason: o.reason } : {}), ...(o.identity === 'system' ? { scheduled: true } : {}) }, ip: o.ip })
        created++
        totalPence += d.payable
        if (hold) held++
      }
    }
    // the period's marker, in the same transaction as its payouts (a lost answer can't leave one without the other); a run that pays
    // nobody still writes it, so the job doesn't try every night
    if (o.marker && !(await markerOf(tx, o.periodEnd)).length)
      await logActivity(tx, { actorUserId: o.by, actorIdentity: o.identity, action: MARKER, targetType: 'payout_period', targetId: o.periodEnd, metadata: { payouts: created, pounds: (totalPence / 100).toFixed(2), held, by: o.identity }, ip: o.ip })
    return { created, totalPence, held, already: false }
  })
}

/** Our team's email that the period's run is ready to approve (M5-26, Q1 the user 21 Dec: once per period, whoever made the run; "no
 *  payouts" when there were none), after the commit. notifyAdmins logs only what it sent, so the next night sends one refused. */
export async function runReadyEmail(db: typeof Db, periodEnd: string): Promise<void> {
  try {
    const [m] = await db.execute<{ metadata: { payouts?: number; pounds?: string; held?: number } }>(sql`select metadata from public.activity_log where action = ${MARKER} and target_type = 'payout_period' and target_id = ${periodEnd} order by id limit 1`)
    if (!m) return
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`email.admin_payout_run_ready_sent:${periodEnd}`}))`)
      const [had] = await tx.execute(sql`select 1 from public.activity_log where action = 'email.admin_payout_run_ready_sent' and target_type = 'payout_period' and target_id = ${periodEnd} limit 1`)
      if (had) return
      const n = m.metadata.payouts ?? 0
      const upTo = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${periodEnd}T00:00:00Z`))
      const summary = n === 0 ? 'No payouts to make for this period.' : `${n === 1 ? '1 payout' : `${n} payouts`} worth £${m.metadata.pounds ?? '0.00'}${m.metadata.held ? `, ${m.metadata.held} held` : ''}, ready for a second admin to approve and send.`
      await notifyAdmins(db, 'payouts', 'admin-payout-run-ready', { upTo, summary }, { action: 'email.admin_payout_run_ready_sent', organisationId: null, targetType: 'payout_period', targetId: periodEnd }, null)
    })
  } catch (e) {
    console.error(`payout run email for ${periodEnd}: ${(e as Error)?.message ?? 'error'}`)
  }
}

/** The daily job's step (M5-26, D5): the not-ready payout accounts are refreshed every night; on or after a period's payout day with no
 *  run for it yet, every account is refreshed and the period's run is drafted, then our team is emailed. Nothing on a night with no bank
 *  holiday list (the payout day could be a substitute holiday). It never approves or sends. */
export async function scheduledPayoutRun(db: typeof Db, until?: Date) {
  const [f, h] = await Promise.all([fees(db), bankHolidays()])
  const today = ukToday()
  if (!h.known) {
    await logActivity(db, { actorUserId: null, actorIdentity: 'system', action: 'payout.run_skipped', targetType: 'day', targetId: today, metadata: { why: 'no bank holiday list' }, ip: null })
    return { skipped: true, created: 0 }
  }
  // a provider who finished Stripe's onboarding without coming back shows as ready (Next payout, the run)
  await refreshPayoutAccounts(db, false, until)
  const periodEnd = latestDuePeriod(today, f.payoutDay, h.days)
  let created = 0
  if (!(await markerOf(db, periodEnd)).length) {
    await refreshPayoutAccounts(db, true, until)
    created = (await makePayoutRun(db, { periodEnd, by: null, identity: 'system', ip: null, reason: null, marker: true })).created
  }
  await runReadyEmail(db, periodEnd)
  return { skipped: false, created }
}
/** What the step would do tonight (the job's script without --confirm) */
export async function scheduledPayoutPreview(db: typeof Db): Promise<string[]> {
  const [f, h] = await Promise.all([fees(db), bankHolidays()])
  if (!h.known) return ['no bank holiday list: nothing tonight']
  const today = ukToday()
  const periodEnd = latestDuePeriod(today, f.payoutDay, h.days)
  if ((await markerOf(db, periodEnd)).length) {
    // the next period: the end of the month after this one
    const d = new Date(`${periodEnd}T00:00:00Z`)
    const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0)).toISOString().slice(0, 10)
    return [`up to ${periodEnd}: already run; the next run (up to ${next}) is on ${payoutDayOf(next, f.payoutDay, h.days)}`]
  }
  return [`draft the run up to ${periodEnd} (its payout day was ${payoutDayOf(periodEnd, f.payoutDay, h.days)})`]
}

// ---- the transfer at Stripe (send's Stripe step, apart so it can be tested without a key; system review S3) ----------------------------
export type TransferApi = Pick<Stripe, 'transfers'>
/** The attempt's idempotency key, always the same for the same attempt, never from the clock: `payout-<id>` first; after each refusal a
 *  new one (`-<refusals>`, QA 47-1: Stripe keeps a refusal for its key for a day); after a Stripe server error since the last refusal,
 *  one named by that error's log line (`-again-<log id>`), so two presses after one error still send one key. */
export function transferKey(payoutId: string, last: { refusals: number; unsureLogId: string | null }): string {
  if (last.unsureLogId) return `payout-${payoutId}-again-${last.unsureLogId}`
  return last.refusals ? `payout-${payoutId}-${last.refusals}` : `payout-${payoutId}`
}
type TransferStop = { stop: 'unchecked' | 'refused' | 'unsure' | 'later' | 'none'; reason: string; message?: string }
/** Look first, then make one: a transfer Stripe already made for this payout (ours by its metadata, never reversed) is used; when Stripe
 *  can't be asked, it stops (`unchecked`, never "none found"); otherwise one transfer under `key`. Stripe's error sorted by errorKind:
 *  `refused` (it answered no: no money moved), `unsure` (its own 5xx: it may have acted), `later` (no answer: the same key next time). */
// `create: false` (a suspended provider's payout claimed before, C3): only look; none found is `none`, and nothing is made
export async function transferStep(api: TransferApi, w: { id: string; ref: string; amountPence: number; account: string }, key: string, o: { create: boolean } = { create: true }): Promise<{ transfer: Stripe.Transfer; found: boolean } | TransferStop> {
  let made: Stripe.Transfer | undefined
  try {
    made = (await api.transfers.list({ transfer_group: w.ref, limit: 10 })).data.find((t) => t.metadata?.payout_id === w.id && !t.reversed)
  } catch (e) {
    return { stop: 'unchecked', reason: errorKind(e).reason }
  }
  if (made) return { transfer: made, found: true }
  if (!o.create) return { stop: 'none', reason: 'no transfer at Stripe' }
  try {
    const transfer = await api.transfers.create(
      { amount: w.amountPence, currency: 'gbp', destination: w.account, transfer_group: w.ref, description: `ReadTraining payout ${w.ref}`, metadata: { payout_id: w.id, payout_ref: w.ref } },
      { idempotencyKey: key },
    )
    return { transfer, found: false }
  } catch (e) {
    const k = errorKind(e)
    return { stop: k.kind === 'refused' ? 'refused' : k.server ? 'unsure' : 'later', reason: k.reason, message: (e as { message?: string })?.message }
  }
}
// what our admin is told for each stop
export const STOP_WORDS: Record<TransferStop['stop'], (stripe?: string) => string> = {
  unchecked: () => 'We couldn’t check with Stripe whether this payout was already sent. Try again in a few minutes: it will be sent once.',
  // Stripe's own message usually ends with a full stop: dropped, so the sentence never reads ".." (QA, S3)
  refused: (m) => `Stripe didn’t send it: ${(m ?? 'refused').trim().replace(/[.\s]+$/, '')}. Fix that, then send it again.`,
  unsure: () => 'Stripe didn’t confirm this transfer. Send it again in a few minutes: we’ll check with Stripe first, so it is never sent twice.',
  later: () => 'We couldn’t reach Stripe. Try again in a moment: it will be sent once.',
  none: () => 'This provider is suspended, and Stripe has no transfer for this payout, so nothing was sent. It is now held until they are reinstated.',
}

export const payoutsRouter = createTRPCRouter({
  // What a run up to `periodEnd` would pay each provider, by kind: payable now, held back for an open refund request or dispute,
  // not delivered yet; what is already waiting in unsent payouts; and whether its payout account can be sent transfers.
  preview: adminProcedure('admin.payouts.view')
    .input(z.object({ periodEnd: day }))
    .query(async ({ ctx, input }) => {
      // an account Stripe made ready since we last looked (the owner never came back to our site) shows as ready
      await refreshPayoutAccounts(ctx.db, false)
      const list = await due(ctx.db, input.periodEnd)
      const side = (d: Due) => ({ payable: p(Math.max(0, d.payable)), carried: p(Math.min(0, d.payable)), held: p(d.held), later: p(d.later) })
      return list.map((r) => ({ providerId: r.id, name: r.name, slug: r.slug, status: r.status, account: accountOf(r), waiting: p(r.waiting), transfer: side(r.transfer), recorded: side(r.recorded), payable: p(Math.max(0, r.transfer.payable) + Math.max(0, r.recorded.payable)) }))
    }),

  // The month's payout (plan M10, the client's rule): what a run pays up to (the end of the month before its payout day's), the next payout day (the
  // payout day of Financial settings as a working day: weekends and England and Wales bank holidays skipped) and whether the bank
  // holidays could be read. Only a Full admin may run up to another day, with a reason (run).
  schedule: adminProcedure('admin.payouts.view').query(async ({ ctx }) => {
    const today = ukToday()
    const [f, h] = await Promise.all([fees(ctx.db), bankHolidays()])
    return { periodEnd: payoutPeriodEnd(today, f.payoutDay, h.days), nextPayoutDay: nextPayoutDay(today, f.payoutDay, h.days), payoutDay: f.payoutDay, holidaysKnown: h.known, canChange: ctx.actor.admin?.preset === 'full' }
  }),

  list: adminProcedure('admin.payouts.view')
    .input(z.object({ status: z.enum(STATUS).optional(), providerId: z.string().uuid().optional() }))
    .query(async ({ ctx, input }) => {
      const where = [sql`true`]
      if (input.status) where.push(sql`w.status = ${input.status}`)
      if (input.providerId) where.push(sql`w.provider_id = ${input.providerId}::uuid`)
      const rows = await ctx.db.execute<{ id: string; ref: string; amount_pence: number; held_back_pence: number; status: string; hold_reason: string | null; period_end: string; created_at: string; approved_at: string | null; sent_at: string | null; kind: Kind; stripe_transfer_id: string | null; provider: string; slug: string; created_by_id: string | null; created_by: string | null; approved_by: string | null; sent_by: string | null; scheduled: boolean }>(sql`
        select w.id, w.ref, w.amount_pence, w.held_back_pence, w.status, w.hold_reason, to_char(w.period_end, 'YYYY-MM-DD') period_end, w.created_at, w.approved_at, w.sent_at, w.kind, w.stripe_transfer_id,
               g.name provider, g.slug, w.created_by created_by_id, ${who('w.created_by')} created_by, ${who('w.approved_by')} approved_by, ${who('w.sent_by')} sent_by,
               exists (select 1 from public.activity_log c where c.action = 'admin.payout_created' and c.target_id = w.ref and c.actor_identity = 'system') scheduled
        from ${payouts} w join ${organisations} g on g.id = w.provider_id
        where ${sql.join(where, sql` and `)}
        order by (w.status = 'sent'), w.created_at desc limit 300`)
      const [counts] = await ctx.db.execute<Record<(typeof STATUS)[number], number>>(sql`
        select count(*) filter (where status = 'draft')::int draft, count(*) filter (where status = 'approved')::int approved,
               count(*) filter (where status = 'held')::int held, count(*) filter (where status = 'sent')::int sent from ${payouts}`)
      return {
        counts,
        payouts: rows.map((w) => ({ id: w.id, ref: w.ref, amount: p(w.amount_pence), heldBack: p(w.held_back_pence), status: w.status, kind: w.kind, transferId: w.stripe_transfer_id, holdReason: w.hold_reason, periodEnd: w.period_end, at: new Date(w.created_at).toISOString(), approvedAt: w.approved_at && new Date(w.approved_at).toISOString(), sentAt: w.sent_at && new Date(w.sent_at).toISOString(), provider: w.provider, providerSlug: w.slug, createdBy: w.created_by, scheduled: w.scheduled, mine: w.created_by_id === ctx.user.id, canApprove: w.status === 'draft' && can(ctx.actor, 'admin.payouts.approve', { createdBy: w.created_by_id ?? undefined }), approvedBy: w.approved_by, sentBy: w.sent_by })),
      }
    }),

  // One payout and the ledger entries it pays (payout_items: each entry is paid once)
  get: adminProcedure('admin.payouts.view')
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const [w] = await ctx.db.execute<{ id: string; ref: string; provider_id: string; period_end: string; amount_pence: number; status: string; provider: string; kind: Kind; stripe_transfer_id: string | null }>(sql`
        select w.id, w.ref, w.provider_id, to_char(w.period_end, 'YYYY-MM-DD') period_end, w.amount_pence, w.status, g.name provider, w.kind, w.stripe_transfer_id
        from ${payouts} w join ${organisations} g on g.id = w.provider_id where w.id = ${input.id}::uuid`)
      if (!w) throw new TRPCError({ code: 'NOT_FOUND', message: 'That payout no longer exists.' })
      const entries = await ctx.db.execute<{ id: number; at: string; type: string; gross_pence: number; discount_pence: number; fee_pence: number; commission_pence: number; provider_pence: number; note: string | null; ref: string | null }>(sql`
        select l.id, l.at, l.type, l.gross_pence, l.discount_pence, l.fee_pence, l.commission_pence, i.provider_pence, l.note, o.ref
        from public.payout_items i join ${ledgerEntries} l on l.id = i.ledger_entry_id left join public.orders o on o.id = l.order_id
        where i.payout_id = ${w.id}::uuid order by l.at, l.id`)
      return { id: w.id, ref: w.ref, provider: w.provider, periodEnd: w.period_end, amount: p(w.amount_pence), status: w.status, kind: w.kind, transferId: w.stripe_transfer_id, entries: entries.map((e) => ({ id: Number(e.id), at: new Date(e.at).toISOString(), type: e.type, gross: p(e.gross_pence), discount: p(e.discount_pence), fee: p(e.fee_pence), commission: p(e.commission_pence), provider: p(e.provider_pence), note: e.note, ref: e.ref })) }
    }),

  // Draft payouts for every provider with something payable up to the day: one for its online bookings (a Stripe transfer) and one
  // for its staff bookings (recorded), each with the ledger entries it pays. An entry is never in two payouts (its unique key), so
  // nothing is paid twice. One transaction behind a lock only payout runs take, so two runs at once (a double click, two admins)
  // never both count the same entries: the second waits, then finds them taken. A transaction lock, so it is released at commit,
  // which the transaction pooler needs. A transfer payout for a provider whose payout account can't be sent transfers yet is made
  // held, with the reason; a suspended provider's are held too; a rejected provider gets none.
  run: adminProcedure('admin.payouts.manage')
    .input(z.object({ periodEnd: day, reason: z.string().trim().max(500).optional() }))
    .mutation(async ({ ctx, input }) => {
      const today = ukToday()
      if (input.periodEnd > today) throw fieldError('periodEnd', 'Choose today or an earlier day.')
      // the client's rule: a run pays the courses delivered up to the end of the month before its payout day's; another day only by a Full admin, with why
      // (a provider leaving, say), kept on each payout's log line
      const [f, h] = await Promise.all([fees(ctx.db), bankHolidays()])
      const usual = payoutPeriodEnd(today, f.payoutDay, h.days)
      const override = input.periodEnd !== usual
      if (override && ctx.actor.admin?.preset !== 'full') throw fieldError('periodEnd', `This month's payout pays courses delivered up to ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${usual}T00:00:00Z`))}. Only a Full admin can choose another day.`)
      if (override && (input.reason ?? '').length < 3) throw fieldError('reason', 'Enter why this run pays up to another day.')
      // each payout account as Stripe has it now, before the transaction (no Stripe call inside one): ready ones are not held for a
      // switch we never updated, and one Stripe has restricted since is held
      await refreshPayoutAccounts(ctx.db, true)
      // the period's marker (M5-26) only for the usual period run on or after its payout day: an early run or an override never stops
      // the scheduled one
      const marker = !override && today >= payoutDayOf(input.periodEnd, f.payoutDay, h.days)
      const out = await makePayoutRun(ctx.db, { periodEnd: input.periodEnd, by: ctx.user.id, identity: 'admin', ip: ctx.ip, reason: override ? input.reason ?? null : null, marker })
      if (marker) await runReadyEmail(ctx.db, input.periodEnd)
      return { created: out.created }
    }),

  // The approval: the approve-payouts switch (Full admins), never the admin who made the payout, except the super admin (logged as
  // their own request).
  approve: adminProcedure('admin.payouts.approve')
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input, path }) => {
      return ctx.db.transaction(async (tx) => {
        const w = await lockPayout(tx, input.id)
        if (!can(ctx.actor, 'admin.payouts.approve', { createdBy: w.created_by })) {
          // logged as refused either way; a Full admin who made this payout is told why
          const why = can(ctx.actor, 'admin.payouts.approve') ? new TRPCError({ code: 'FORBIDDEN', message: 'You made this payout, so another Full admin approves it.' }) : null
          await refuse(ctx, 'admin.payouts.approve', w.provider_id, path).catch((error) => {
            throw why ?? error
          })
        }
        if (w.status !== 'draft') throw new TRPCError({ code: 'BAD_REQUEST', message: 'Only a payout waiting for approval can be approved.' })
        await refuseUnlessActive(tx, w.provider_id)
        await refuseOpenCase(tx, w.id)
        await tx.execute(sql`update ${payouts} set status = 'approved', approved_by = ${ctx.user.id}::uuid, approved_at = now() where id = ${w.id}::uuid`)
        const own = w.created_by === ctx.user.id // only the super admin gets here (packages/permissions `superMayOwn`)
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: w.provider_id, action: 'admin.payout_approved', targetType: 'payout', targetId: w.ref, metadata: { pounds: (w.amount_pence / 100).toFixed(2), ...(own ? { ownRequest: true } : {}) }, ip: ctx.ip })
        // the super admin approving a payout they made gets its own line in the log (Important), so it is never missed
        if (own) await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: w.provider_id, action: 'admin.own_request_decided', targetType: 'payout', targetId: w.ref, metadata: { decision: 'approve', pounds: (w.amount_pence / 100).toFixed(2) }, ip: ctx.ip })
        return { ok: true }
      })
    }),

  hold: adminProcedure('admin.payouts.manage')
    .input(z.object({ id: z.string().uuid(), reason: z.string().trim().min(3, 'Enter why the payout is held.').max(500) }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.transaction(async (tx) => {
        const w = await lockPayout(tx, input.id)
        if (w.status === 'sent' || w.status === 'held') throw new TRPCError({ code: 'BAD_REQUEST', message: w.status === 'sent' ? 'This payout has been sent.' : 'This payout is already held.' })
        if (w.sending_at) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This payout is being sent with Stripe, so it can’t be held. Open it again in a moment.' })
        await tx.execute(sql`update ${payouts} set status = 'held', hold_reason = ${input.reason} where id = ${w.id}::uuid`)
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: w.provider_id, action: 'admin.payout_held', targetType: 'payout', targetId: w.ref, metadata: { reason: input.reason }, ip: ctx.ip })
        return { ok: true }
      })
    }),

  // Released, it goes back to where it was: approved if a Full admin had approved it (and its amount hasn't changed since), otherwise waiting for approval.
  release: adminProcedure('admin.payouts.manage')
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.transaction(async (tx) => {
        const w = await lockPayout(tx, input.id)
        if (w.status !== 'held') throw new TRPCError({ code: 'BAD_REQUEST', message: 'This payout is not held.' })
        await refuseUnlessActive(tx, w.provider_id)
        await refuseOpenCase(tx, w.id)
        await tx.execute(sql`update ${payouts} set status = ${w.approved_by ? 'approved' : 'draft'}, hold_reason = null where id = ${w.id}::uuid`)
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: w.provider_id, action: 'admin.payout_released', targetType: 'payout', targetId: w.ref, metadata: {}, ip: ctx.ip })
        return { ok: true }
      })
    }),

  // Record that an approved recorded payout was paid outside the platform (a bank transfer): the ledger's "payout" entry takes it
  // off the provider's balance. A transfer payout is sent with Stripe instead (send).
  markSent: adminProcedure('admin.payouts.manage')
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.transaction(async (tx) => {
        const w = await lockPayout(tx, input.id)
        if (w.kind === 'transfer') throw new TRPCError({ code: 'BAD_REQUEST', message: 'This payout is paid with Stripe: use Send with Stripe.' })
        if (w.status !== 'approved') throw new TRPCError({ code: 'BAD_REQUEST', message: 'Only an approved payout can be marked as sent.' })
        await refuseUnlessActive(tx, w.provider_id)
        await refuseOpenCase(tx, w.id)
        await tx.execute(sql`update ${payouts} set status = 'sent', sent_by = ${ctx.user.id}::uuid, sent_at = now() where id = ${w.id}::uuid`)
        await tx.insert(ledgerEntries).values({ type: 'payout', providerId: w.provider_id, payoutId: w.id, providerPence: -w.amount_pence, note: `Payout ${w.ref}`, createdBy: ctx.user.id })
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: w.provider_id, action: 'admin.payout_sent', targetType: 'payout', targetId: w.ref, metadata: { pounds: (w.amount_pence / 100).toFixed(2) }, ip: ctx.ip })
        // the provider's money roles: the bell with the change (M5-27); the email after the commit
        await payoutSentBell(tx, w)
        return { ok: true }
      }).then(async (out) => {
        await afterPayoutSent(ctx.db, input.id)
        return out
      })
    }),

  // Send an approved transfer payout with Stripe (M4-47): checked first (approved, the provider's account can be sent transfers by
  // Stripe's own say, read now), then one Stripe transfer to its Connect account, outside any database transaction; then saved as
  // sent with the transfer's id and the "payout" ledger entry. Sent once, however it is pressed:
  //   - a transfer already made for this payout (its transfer_group is the payout's reference) is used, never a second one;
  //   - Stripe's idempotency key is the payout's id and its attempt: pressed twice, or by two admins, one transfer. A transfer
  //     Stripe refuses (not enough available balance yet, the account not ready) leaves the payout approved with Stripe's reason,
  //     and is logged (admin.payout_send_failed), so the next send is a new attempt with a new key: Stripe keeps a key's answer,
  //     refusals included, for 24 hours, so reusing it would refuse every retry for a day even once the cause is fixed (QA 47-1).
  //     A send that never got Stripe's answer (the network) keeps its key, so a retry can't make a second transfer.
  //   - a Stripe server error (5xx) is neither (system review S3; Stripe: "treat the outcome as indeterminate"): the transfer may have
  //     been made. The claim is kept, so nothing can take the payout apart meanwhile, and it is logged (admin.payout_send_unsure). The
  //     next send looks first and adopts a transfer Stripe made; only when Stripe says there is none does it try again, with a key named
  //     by that log line (Stripe keeps the error for the old key), so two presses after one error still send one key.
  //   - the look-up must succeed: when Stripe can't be asked, the send stops (never "none found", which could send twice).
  send: adminProcedure('admin.payouts.manage')
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const s = requireStripe()
      const [w] = await ctx.db.execute<{ id: string; ref: string; provider_id: string; status: string; kind: Kind; amount_pence: number; account: string | null; sending_at: string | null; provider_status: string | null }>(sql`
        select w.id, w.ref, w.provider_id, w.status, w.kind, w.amount_pence, a.stripe_account_id account, w.sending_at,
          (select g.status::text from ${organisations} g where g.id = w.provider_id) provider_status
        from ${payouts} w left join public.stripe_accounts a on a.organisation_id = w.provider_id where w.id = ${input.id}::uuid`)
      if (!w) throw new TRPCError({ code: 'NOT_FOUND', message: 'That payout no longer exists.' })
      if (w.kind !== 'transfer') throw new TRPCError({ code: 'BAD_REQUEST', message: 'This payout is recorded, not sent with Stripe: mark it as sent once it is paid.' })
      if (w.status === 'sent') return { ok: true, already: true }
      if (w.status !== 'approved') throw new TRPCError({ code: 'BAD_REQUEST', message: 'Only an approved payout can be sent.' })
      if (!w.account) throw new TRPCError({ code: 'BAD_REQUEST', message: 'The provider hasn’t set up payouts yet.' })
      // a suspended provider (S7): nothing new is sent. Only a payout claimed before (a Stripe server error left it unsure, S3) goes on,
      // to look for the transfer Stripe may have made and record it (the system check's C3); it never makes one
      const active = w.provider_status === 'active'
      if (!active && !w.sending_at) throw notActive(w.provider_status)
      await refuseOpenCase(ctx.db, w.id)
      if (active) {
        const account = await s.v2.core.accounts.retrieve(w.account, { include: ['configuration.recipient'] }).catch(() => null)
        // what Stripe says now is kept, so a restricted account shows as such everywhere (Next payout, the run)
        if (account) await syncStripeAccount(ctx.db, account)
        if (account?.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status !== 'active') {
          throw new TRPCError({ code: 'BAD_REQUEST', message: account ? 'Stripe can’t send transfers to this provider yet: they need to finish setting up payouts.' : 'We couldn’t reach Stripe. Try again in a moment.' })
        }
      }
      // claimed before Stripe is asked (architecture review M1): under the payout's lock it is still approved for the same amount, then
      // marked as being sent, so a refund or dispute opened during Stripe's call leaves it as it is (takeOutOfPayouts) and it can't be
      // held; a send that lost Stripe's answer keeps the claim and is sent again with the same key
      const claim = await ctx.db.transaction(async (tx) => {
        const now = await lockPayout(tx, w.id)
        if (now.status === 'sent') return 'sent' as const
        if (now.status !== 'approved') throw new TRPCError({ code: 'BAD_REQUEST', message: 'Only an approved payout can be sent.' })
        if (now.amount_pence !== w.amount_pence) throw new TRPCError({ code: 'CONFLICT', message: 'This payout changed while you were sending it. Open it again to see it as it is now.' })
        // checked again under the payout's lock: a provider suspended since may only finish a claim already made (C3)
        const status = await providerStatus(tx, w.provider_id)
        if (status !== 'active' && !now.sending_at) throw notActive(status)
        await refuseOpenCase(tx, w.id)
        await tx.execute(sql`update ${payouts} set sending_at = coalesce(sending_at, now()) where id = ${w.id}::uuid`)
        return status === 'active' ? ('claimed' as const) : ('look' as const)
      })
      if (claim === 'sent') return { ok: true, already: true }
      // the attempt's key (transferKey), read before Stripe is asked
      const [f] = await ctx.db.execute<{ n: number; unsure: string | null }>(sql`
        select count(*) filter (where action = 'admin.payout_send_failed')::int n,
          (select max(u.id)::text from public.activity_log u where u.target_type = 'payout' and u.target_id = ${w.ref} and u.action = 'admin.payout_send_unsure'
            and u.id > coalesce((select max(x.id) from public.activity_log x where x.target_type = 'payout' and x.target_id = ${w.ref} and x.action = 'admin.payout_send_failed'), 0)) unsure
        from public.activity_log where target_type = 'payout' and target_id = ${w.ref}`)
      const step = await transferStep(s, { id: w.id, ref: w.ref, amountPence: w.amount_pence, account: w.account }, transferKey(w.id, { refusals: f.n, unsureLogId: f.unsure }), { create: claim === 'claimed' })
      if ('stop' in step) {
        // C3: the provider is suspended and Stripe has no transfer for this payout, so no money went: no longer being sent, and held with
        // the other payouts of a suspended provider until they are reinstated and an admin releases it
        if (step.stop === 'none') {
          await ctx.db.transaction(async (tx) => {
            const now = await lockPayout(tx, w.id)
            if (now.status === 'sent') return
            await tx.execute(sql`update ${payouts} set sending_at = null, status = 'held', hold_reason = ${PROVIDER_SUSPENDED} where id = ${w.id}::uuid`)
            await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: w.provider_id, action: 'admin.payout_held', targetType: 'payout', targetId: w.ref, metadata: { reason: PROVIDER_SUSPENDED, noTransfer: true }, ip: ctx.ip })
          })
        }
        if (step.stop === 'refused') {
          // Stripe answered no: no money moved, so the payout is no longer being sent (a refund or dispute may take it apart again),
          // and the next send is a new attempt (a new key)
          await ctx.db.execute(sql`update ${payouts} set sending_at = null where id = ${w.id}::uuid and status <> 'sent'`)
          await logActivity(ctx.db, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: w.provider_id, action: 'admin.payout_send_failed', targetType: 'payout', targetId: w.ref, metadata: { reason: step.reason.slice(0, 200), attempt: f.n + 1 }, ip: ctx.ip })
        }
        // Stripe's own error (5xx): it may have made the transfer; the claim stays and the next send looks first
        if (step.stop === 'unsure') await logActivity(ctx.db, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: w.provider_id, action: 'admin.payout_send_unsure', targetType: 'payout', targetId: w.ref, metadata: { reason: step.reason.slice(0, 200), pounds: (w.amount_pence / 100).toFixed(2) }, ip: ctx.ip })
        throw new TRPCError({ code: 'BAD_REQUEST', message: STOP_WORDS[step.stop](step.message) })
      }
      const transfer = step.transfer
      return ctx.db.transaction(async (tx) => {
        const now = await lockPayout(tx, w.id)
        // sent already (another admin, or a second press, got here first with the same transfer)
        if (now.status === 'sent') return { ok: true, already: true }
        await tx.execute(sql`update ${payouts} set status = 'sent', sending_at = null, stripe_transfer_id = ${transfer.id}, hold_reason = null, sent_by = ${ctx.user.id}::uuid, sent_at = now() where id = ${w.id}::uuid`)
        await tx.insert(ledgerEntries).values({ type: 'payout', providerId: w.provider_id, payoutId: w.id, providerPence: -w.amount_pence, note: `Payout ${w.ref} (Stripe ${transfer.id})`, createdBy: ctx.user.id })
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: w.provider_id, action: 'admin.payout_sent', targetType: 'payout', targetId: w.ref, metadata: { pounds: (w.amount_pence / 100).toFixed(2), transfer: transfer.id, ...(now.status !== 'approved' ? { was: now.status } : {}) }, ip: ctx.ip })
        // the provider's money roles: the bell with the change (M5-27); the email after the commit
        await payoutSentBell(tx, w)
        return { ok: true, transfer: transfer.id }
      }).then(async (out) => {
        if (!('already' in out)) await afterPayoutSent(ctx.db, w.id)
        return out
      })
    }),
})

const TYPES = ['purchase', 'refund', 'cancel', 'dispute', 'charge', 'adjust', 'payout'] as const
export const ledgerRouter = createTRPCRouter({
  // Every entry in numbered pages, newest or oldest first by date (an entry can be dated earlier than it was saved, like a
  // payout up to a past day); by provider and type. Totals for everything that matches, and how many of each type.
  list: adminProcedure('admin.ledger.view')
    .input(z.object({ providerId: z.string().uuid().optional(), type: z.enum(TYPES).optional(), ...paging }))
    .query(async ({ ctx, input }) => {
      const where = [sql`true`]
      if (input.providerId) where.push(sql`l.provider_id = ${input.providerId}::uuid`)
      if (input.type) where.push(sql`l.type = ${input.type}`)
      const totalsWhere = sql.join(where, sql` and `)
      const rows = await ctx.db.execute<{ id: number; total: number; at: string; type: string; gross_pence: number; discount_pence: number; fee_pence: number; commission_pence: number; provider_pence: number; note: string | null; ref: string | null; payout_ref: string | null; provider: string | null; by: string | null }>(sql`
        select l.id, ${total} total, l.at, l.type, l.gross_pence, l.discount_pence, l.fee_pence, l.commission_pence, l.provider_pence, l.note, o.ref, w.ref payout_ref, g.name provider, ${who('l.created_by')} as "by"
        from ${ledgerEntries} l left join public.orders o on o.id = l.order_id left join ${payouts} w on w.id = l.payout_id left join ${organisations} g on g.id = l.provider_id
        where ${sql.join(where, sql` and `)} order by ${orderBy(sql`l.at`, input.dir, sql`l.id`)} ${window(input.page, input.limit)}`)
      const [t] = await ctx.db.execute<{ gross: number; discount: number; fee: number; commission: number; provider: number }>(sql`
        select coalesce(sum(gross_pence), 0)::int gross, coalesce(sum(discount_pence), 0)::int discount, coalesce(sum(fee_pence), 0)::int fee, coalesce(sum(commission_pence), 0)::int commission, coalesce(sum(provider_pence), 0)::int provider
        from ${ledgerEntries} l where ${totalsWhere}`)
      const byType = await ctx.db.execute<{ type: (typeof TYPES)[number]; n: number }>(sql`
        select l.type, count(*)::int n from ${ledgerEntries} l where ${input.providerId ? sql`l.provider_id = ${input.providerId}::uuid` : sql`true`} group by l.type`)
      const counts: Record<(typeof TYPES)[number] | 'all', number> = { all: 0, purchase: 0, refund: 0, cancel: 0, dispute: 0, charge: 0, adjust: 0, payout: 0 }
      for (const r of byType) (counts[r.type] = r.n), (counts.all += r.n)
      return {
        counts,
        total: rows[0]?.total ?? 0,
        totals: { gross: p(t.gross), discount: p(t.discount), fee: p(t.fee), commission: p(t.commission), provider: p(t.provider) },
        entries: rows.map((e) => ({ id: Number(e.id), at: new Date(e.at).toISOString(), type: e.type, gross: p(e.gross_pence), discount: p(e.discount_pence), fee: p(e.fee_pence), commission: p(e.commission_pence), provider: p(e.provider_pence), note: e.note, orderRef: e.ref, payoutRef: e.payout_ref, providerName: e.provider, by: e.by })),
      }
    }),

  // A correction on a provider's balance: an adjustment (either way, e.g. a goodwill credit or a fix) or a charge (a
  // retrospective commission when a provider was paid outside the platform). Always with a note.
  adjust: adminProcedure('admin.adjustments.create')
    .input(z.object({ providerId: z.string().uuid('Choose a provider.'), type: z.enum(['adjust', 'charge']), amountPence: z.number().int().refine((n) => n !== 0, 'Enter an amount.').refine((n) => Math.abs(n) <= 100_000_00, 'Enter a smaller amount.'), note: z.string().trim().min(3, 'Enter what this is for.').max(500) }))
    .mutation(async ({ ctx, input }) => {
      if (input.type === 'charge' && input.amountPence < 0) throw fieldError('amountPence', 'A charge is an amount the provider owes: enter it without a minus sign.')
      const [g] = await ctx.db.execute<{ id: string }>(sql`select id from ${organisations} where id = ${input.providerId}::uuid and type = 'provider'`)
      if (!g) throw fieldError('providerId', 'Choose a provider.')
      const providerPence = input.type === 'charge' ? -input.amountPence : input.amountPence
      await ctx.db.transaction(async (tx) => {
        await tx.insert(ledgerEntries).values({ type: input.type, providerId: g.id, providerPence, commissionPence: input.type === 'charge' ? input.amountPence : 0, note: input.note, createdBy: ctx.user.id })
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', organisationId: g.id, action: input.type === 'charge' ? 'admin.provider_charged' : 'admin.balance_adjusted', targetType: 'organisation', targetId: g.id, metadata: { pounds: (providerPence / 100).toFixed(2), note: input.note }, ip: ctx.ip })
      })
      return { ok: true }
    }),
})

export const feesRouter = createTRPCRouter({
  get: adminProcedure('admin.commission.view').query(async ({ ctx }) => {
    const f = await fees(ctx.db)
    return { cardPercent: f.cardBps / 100, bnplPercent: f.bnplBps / 100, payoutDay: f.payoutDay, bnplOn: f.bnplOn, bnplMinPounds: f.bnplMinPence / 100, disputeFee: f.disputeFee, cancelledDateFee: f.cancelledDateFee, changedAt: f.changedAt }
  }),
  // The payment fees taken from new orders, and the payout day; existing orders keep the fee they were booked with.
  set: adminProcedure('admin.finance.settings')
    .input(z.object({ cardBps: z.number().int().min(0, 'Enter 0% to 10%.').max(1000, 'Enter 0% to 10%.'), bnplBps: z.number().int().min(0, 'Enter 0% to 15%.').max(1500, 'Enter 0% to 15%.'), payoutDay: z.number().int().min(1, 'Enter a day from 1 to 28.').max(28, 'Enter a day from 1 to 28.'), bnplOn: z.boolean(), bnplMinPence: z.number().int().min(100, 'Enter £1 to £8,000.').max(800000, 'Enter £1 to £8,000.'), disputeFee: z.enum(DISPUTE_FEE).optional(), cancelledDateFee: z.enum(CANCELLED_DATE_FEE).optional() }))
    .mutation(async ({ ctx, input }) => {
      const before = await fees(ctx.db)
      const value = { cardBps: input.cardBps, bnplBps: input.bnplBps, payoutDay: input.payoutDay, bnplOn: input.bnplOn, bnplMinPence: input.bnplMinPence, disputeFee: input.disputeFee ?? before.disputeFee, cancelledDateFee: input.cancelledDateFee ?? before.cancelledDateFee }
      await ctx.db.transaction(async (tx) => {
        await tx.insert(platformSettings).values({ key: FEES_KEY, value, updatedBy: ctx.user.id }).onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedBy: ctx.user.id, updatedAt: new Date() } })
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'admin', action: 'admin.fees_changed', targetType: 'setting', targetId: FEES_KEY, metadata: { from: { card: before.cardBps / 100, bnpl: before.bnplBps / 100, payoutDay: before.payoutDay, klarna: before.bnplOn, klarnaFrom: before.bnplMinPence / 100, disputeFee: before.disputeFee, cancelledDateFee: before.cancelledDateFee }, to: { card: input.cardBps / 100, bnpl: input.bnplBps / 100, payoutDay: input.payoutDay, klarna: input.bnplOn, klarnaFrom: input.bnplMinPence / 100, disputeFee: value.disputeFee, cancelledDateFee: value.cancelledDateFee } }, ip: ctx.ip })
      })
      return { ok: true, defaults: DEFAULT_FEES }
    }),
})
