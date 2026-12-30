import { randomUUID } from 'node:crypto'

import type { Request, Response } from 'express'

import { db } from '../../lib/db.mjs'
import { logActivity } from '../../lib/activity.mjs'
import { kv, kvPrefix } from '../../lib/rateLimit.mjs'
import { catchUpAfterPayment } from '../checkout/after.mjs'
import { linksToRemind, remindLinks } from '../checkout/payLink.mjs'
import { cronAllowed, lapsedBookings, tidyHolds } from '../checkout/tidy.mjs'
import { refundsToRetry, retryRefunds } from '../admin/refundSend.mjs'
import { catchUpRefundEmails } from '../admin/refundEmails.mjs'
import { overdueToday, refundsOverdue } from '../admin/refundOverdue.mjs'
import { scheduledPayoutPreview, scheduledPayoutRun } from '../admin/payouts.mjs'
import { lapsedChoices, refundLapsedChoices } from '../checkout/dateChoice.mjs'
import { courseReminders, remindersDue } from '../checkout/reminders.mjs'
import { catchUpEnquiryEmails, enquiriesToWipe, wipeOldEnquiries } from '../enquiries/retention.mjs'

// The daily job (M5-48): Vercel Cron calls GET /api/cron/tidy-holds once a day at 03:00 UTC (vercel.json; Production only, with the
// CRON_SECRET). It runs DAILY_STEPS in order, each on its own: one that fails never stops the others, and the whole run keeps inside
// Vercel's time limit (Hobby with Fluid compute: 300 seconds, which is also its maximum, so no setting is needed) by starting no step
// once DAILY_BUDGET_MS has passed; a step skipped for time runs the next night. On dev and Preview it is run by hand
// (pnpm --filter @readtraining/api daily:job). A failed step writes one Important activity line (system.job_step_failed, decided by
// the user, 18 Dec), so our team sees it; a good night writes nothing.
//
// Every step must:
//   - stand alone: read the database, never another step's result;
//   - be safe to run twice: once-only keys, an "already done" check, or a state that moves on;
//   - have a limit per run, leaving the rest for the next one;
//   - make Stripe and email calls outside any transaction, with our own idempotency keys;
//   - if it moves money: claim each row under its own row lock (select … for update skip locked), check its state again, commit the
//     claim, and only then call Stripe, outside the transaction (M5-15's refund retries are built on this);
//   - fit in the time left, or stop by `until`.
// Two runs never overlap (a lease in the shared store: a run that finds it held stops at once); without a store (local, a test copy)
// a run goes ahead, as every step is safe twice anyway.
// Later tasks add their steps: M5-15 refund retries (after holds), M5-18 overdue requests, M5-26 the payout run, M5-38 payment links,
// M5-41 the 14-day refunds, M5-44 course reminders. The emails catch-up stays last, so it also sends what earlier steps changed.

type Db = typeof db
export type StepResult = Record<string, number | boolean>
export type DailyStep = {
  name: string
  /** what it does, in words (the activity log line and the script) */
  label: string
  run: (conn: Db, until: Date) => Promise<StepResult>
  /** what it would look at now, without changing anything (the script without --confirm) */
  preview?: (conn: Db) => Promise<string[]>
  /** run by the live site's cron only: the script leaves it out unless it is named (--only), e.g. one that sends real emails */
  liveOnly?: boolean
}

export const DAILY_STEPS: DailyStep[] = [
  {
    name: 'holds',
    label: 'Tidy up unfinished bookings',
    run: async (conn) => ({ ...(await tidyHolds(conn)) }),
    preview: async (conn) => (await lapsedBookings(conn, 10_000)).map((p) => `${p.ref}${p.intent ? `  (${p.intent})` : '  (no Stripe payment)'}`),
  },
  {
    // refunds approved to go back through Stripe that Stripe didn't take at the time (unreachable, busy): sent again, each claimed
    // under its own lock and looked for at Stripe first, so never twice (M5-15, J1)
    name: 'refunds',
    label: 'Send refunds Stripe didn’t take at the time',
    run: async (conn, until) => ({ ...(await retryRefunds(conn, until)) }),
    preview: async (conn) => (await refundsToRetry(conn, 10_000)).map((r) => `${r.ref}  £${r.pounds}`),
  },
  {
    // overdue refund requests (M5-18): the provider's reminder and overdue notice, our team's daily summary, each once; nothing at all
    // on a night with no bank holiday list. It sends real emails, so the live cron only (named with --only to run it by hand)
    name: 'refundsOverdue',
    label: 'Remind providers of refund requests and tell our team what is overdue',
    run: async (conn) => ({ ...(await refundsOverdue(conn)) }),
    preview: async (conn) => {
      const t = await overdueToday(conn)
      if (!t.known) return ['no bank holiday list: nothing would be sent tonight']
      return [...t.remind.map((w) => `remind ${w.ref} (answer by ${w.answerBy})`), ...t.late.map((w) => `overdue ${w.ref} (was due ${w.answerBy})`), ...(t.overdue.length ? [`summary: ${t.overdue.length} overdue, the oldest ${t.overdue[0].ref}`] : [])]
    },
    liveOnly: true,
  },
  {
    // a date the provider cancelled (M5-41, T7): each booking unchosen after 14 days is refunded in full by the rule (a £0 one is
    // cancelled), once; a missed night catches up; one with a dispute open waits for it. Money moves and emails go, so the live cron only
    name: 'cancelledDateRefunds',
    label: 'Refund bookings on cancelled dates after 14 days',
    run: async (conn, until) => ({ ...(await refundLapsedChoices(conn, until)) }),
    preview: async (conn) => (await lapsedChoices(conn, 10_000)).map((o) => `${o.ref}  chose nothing by ${o.deadline}`),
    liveOnly: true,
  },
  {
    // the month's payout run (M5-26, D5): drafted on or after the payout day (a missed night caught up), never approved or sent; the
    // not-ready payout accounts refreshed every night. Our team is emailed, so the live cron only
    name: 'payoutRun',
    label: 'Draft the month’s payout run on the payout day',
    run: async (conn, until) => ({ ...(await scheduledPayoutRun(conn, until)) }),
    preview: (conn) => scheduledPayoutPreview(conn),
    liveOnly: true,
  },
  {
    // payment links ending in the next six hours (M5-38): the customer's reminder, once for each link sent. It sends real emails, so
    // the live cron only. Once a day until the job can run every 15 minutes (decision D)
    name: 'linkReminders',
    label: 'Remind customers of payment links ending soon',
    run: async (conn) => ({ ...(await remindLinks(conn)) }),
    preview: async (conn) => (await linksToRemind(conn, 10_000)).map((p) => `${p.ref}  ends ${new Date(p.hold).toISOString()}`),
    liveOnly: true,
  },
  {
    // the course reminder (M5-44, D6): each learner on a date starting within two days, once per learner and date. Real emails, so
    // the live cron only
    name: 'courseReminders',
    label: 'Remind learners of courses starting in two days',
    run: async (conn, until) => ({ ...(await courseReminders(conn, until)) }),
    preview: async (conn) => (await remindersDue(conn, 10_000)).map((o) => `${o.ref}  starts ${o.starts_on}`),
    liveOnly: true,
  },
  {
    // team training enquiries made or passed on in the last two days: their emails again, only what the email service refused
    // (Phase 6 Q3, built with M5-44). The live cron only
    name: 'enquiryEmails',
    label: 'Send enquiry emails that didn’t go',
    run: async (conn) => ({ looked: await catchUpEnquiryEmails(conn) }),
    liveOnly: true,
  },
  {
    // enquiries untouched for 24 months: the person's details wiped, the counts kept (Phase 6 Q2, built with M5-44). The live cron only
    name: 'enquiryRetention',
    label: 'Remove the details of enquiries over 24 months old',
    run: async (conn, until) => ({ ...(await wipeOldEnquiries(conn, until)) }),
    preview: async (conn) => (await enquiriesToWipe(conn, 10_000)).map((e) => e.ref),
    liveOnly: true,
  },
  {
    name: 'emails',
    label: 'Send booking emails that failed to send',
    run: async (conn) => ({ checked: await catchUpAfterPayment(conn) }),
    // it sends real emails (to whoever the bookings name): only the live cron runs it, as before M5-48
    liveOnly: true,
  },
  {
    // refund emails the email service refused at the time (M5-17): refunds changed in the last two days, each email still once
    name: 'refund-emails',
    label: 'Send refund emails that failed to send',
    run: async (conn) => ({ checked: await catchUpRefundEmails(conn) }),
    liveOnly: true,
  },
]

/** No step starts once this has passed (300 seconds is Vercel's limit: room for the step that is running). */
export const DAILY_BUDGET_MS = 240_000

export type StepOutcome = { name: string; status: 'done' | 'failed' | 'skipped'; ms: number; result?: StepResult; error?: string }
/** busy: another run held the lease, so this one did nothing */
export type DailyRun = { busy: boolean; steps: StepOutcome[] }

/** The job's lease: one run at a time. take(token): true when taken, false when another run holds it. */
export type Lease = { take: (token: string) => Promise<boolean>; release: (token: string) => Promise<void> }
/** No longer than Vercel's 300-second limit: a run that died holding it frees it by then. */
export const LEASE_SECONDS = 300
export type KvLike = { set: (key: string, value: string, opts: { nx: true; ex: number }) => Promise<unknown>; eval: (script: string, keys: string[], args: string[]) => Promise<unknown> }
/** The lease in the shared store (Upstash, as the rate limits use), or null without one. Released only by the run that took it. */
export function storeLease(store: KvLike | null = kv as KvLike | null, key = `${kvPrefix}:daily-job:lock`): Lease | null {
  if (!store) return null
  return {
    take: async (token) => (await store.set(key, token, { nx: true, ex: LEASE_SECONDS })) === 'OK',
    // compare and delete in one step: never another run's lease (one that took it after ours ran out)
    release: async (token) => void (await store.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", [key], [token])),
  }
}

/** A failure's words for the log: no email address (a database or Stripe error can quote one), at most 500 characters. */
export const cleanError = (text: string) => text.replace(/[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[^\s@<>"'(),;:]+/g, '[email]').slice(0, 500)

/**
 * Runs the steps in order and never throws. First the lease: held by another run, this one stops at once (busy). A step runs only while
 * the budget lasts; one that throws, or is skipped for time, is reported and logged as Important, and the next one still runs.
 */
export async function runDaily(
  steps: DailyStep[],
  { conn = db, budgetMs = DAILY_BUDGET_MS, now = () => Date.now(), lease = storeLease() }: { conn?: Db; budgetMs?: number; now?: () => number; lease?: Lease | null } = {},
): Promise<DailyRun> {
  const token = randomUUID()
  let held = false
  if (lease) {
    try {
      if (!(await lease.take(token))) {
        console.log('daily job: already running (the lease is held): this run stops')
        return { busy: true, steps: [] }
      }
      held = true
    } catch (e) {
      // the store out of reach: go ahead (every step is safe twice), as without a store
      console.warn(`daily job: lease unavailable, running anyway (${(e as Error)?.message?.split('\n')[0] ?? 'error'})`)
    }
  }
  const log = (step: DailyStep, what: string) =>
    logActivity(conn, { actorUserId: null, actorIdentity: 'system', action: 'system.job_step_failed', targetType: 'job', targetId: step.name, metadata: { reason: cleanError(`${step.label}: ${what}`) }, ip: null }).catch((le) =>
      console.error(`daily job: could not log ${step.name}: ${(le as Error)?.message ?? 'error'}`),
    )
  try {
    const started = now()
    const until = new Date(started + budgetMs)
    const out: StepOutcome[] = []
    for (const step of steps) {
      if (now() - started >= budgetMs) {
        out.push({ name: step.name, status: 'skipped', ms: 0, error: 'out of time: runs next time' })
        // so a step that is slow every night can't quietly keep the next one from ever running
        await log(step, 'skipped: out of time (it runs next time)')
        continue
      }
      const t = now()
      try {
        const result = await step.run(conn, until)
        out.push({ name: step.name, status: 'done', ms: now() - t, result })
      } catch (e) {
        const error = cleanError((e as Error)?.message || 'error')
        out.push({ name: step.name, status: 'failed', ms: now() - t, error })
        console.error(`daily job: ${step.name}: ${error}`)
        // on its own, after the step's own work: a step that failed can't take its log line with it
        await log(step, error)
      }
    }
    return { busy: false, steps: out }
  } finally {
    if (held) await lease!.release(token).catch((e) => console.warn(`daily job: could not release the lease (it runs out by itself): ${(e as Error)?.message ?? 'error'}`))
  }
}

/**
 * GET /api/cron/tidy-holds (the path vercel.json's cron calls): refused without the CRON_SECRET (off when none is set) and anywhere
 * but Production; then every step. 200 when every step ran, 500 when one failed (after all of them ran), so Vercel's cron log marks
 * a bad night; the body lists each step's outcome.
 */
export async function dailyJobCron(req: Request, res: Response, { steps = DAILY_STEPS, conn = db, lease = storeLease() }: { steps?: DailyStep[]; conn?: Db; lease?: Lease | null } = {}) {
  res.setHeader('Cache-Control', 'no-store')
  const secret = process.env.CRON_SECRET
  if (!secret) return void res.status(503).json({ error: 'Not set up.' })
  if (!cronAllowed(req.headers.authorization, secret)) return void res.status(401).json({ error: 'Not allowed.' })
  if (process.env.VERCEL_ENV !== 'production') return void res.status(403).json({ error: 'Runs on the live site only. Run it by hand elsewhere (pnpm --filter @readtraining/api daily:job).' })
  const run = await runDaily(steps, { conn, lease })
  if (run.busy) return void res.status(200).json(run)
  console.log(`daily job: ${run.steps.map((s) => `${s.name} ${s.status}${s.result ? ` ${JSON.stringify(s.result)}` : ''}${s.error ? ` (${s.error})` : ''}`).join('; ')}`)
  res.status(run.steps.some((s) => s.status === 'failed') ? 500 : 200).json(run)
}
