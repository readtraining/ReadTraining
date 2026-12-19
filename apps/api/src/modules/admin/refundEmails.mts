import { sql } from '@readtraining/db'

import { renderEmail, wordsFor } from '../../emails/templates.mjs'
import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { sendEmail } from '../../lib/email.mjs'
import { notifyAdmins } from '../../lib/notify.mjs'
import { DONE_WORDS, doneKeyOf } from '../../lib/refundDone.mjs'
import { siteUrl } from '../../lib/supabase.mjs'
import { bankHolidays } from '../../lib/workingDays.mjs'
import { answerByOf } from './refundDecision.mjs'

// The refund emails (M5-17; brief step 9: "refund request received, refund decision"; Q1, Q2 the user, 19 Dec). ONE function,
// afterRefundChange, reads a refund as it stands and sends what that state calls for, each email once (logged with the refund's id and
// what it was for, checked under a lock first): every place that changes a refund calls it after its commit, and the daily job's
// catch-up calls it again for refunds that changed in the last two days, so an email the email service refused goes the next night.
// It never throws and never blocks a refund change.
//
//   a learner's request, asked           → the learner: refund-request-received (or "asked for you" when our team asked); the provider: refund-requested
//   the provider accepted it              → the learner: refund-decision (accepted); our refund admins: admin-refund-accepted (while it waits)
//   the provider rejected it              → the learner: refund-decision (rejected, with the provider's reply)
//   our team declined a learner's request → the learner: refund-decision (declined, with our reason); the provider, when it had accepted it, or
//                                            when we decided instead of it: refund-update
//   our team approved one instead of the provider → the learner: refund-decision (approved, with our reason); the provider: refund-update
//   our team's own refund or a cancellation, approved → the provider: refund-update
//   refunded, any way                     → the learner: refund-done, saying where the money went (the same words as their page)
//   withdrawn, failed                     → nothing (the learner did it; our team sorts a failure out and they hear once it's paid)
// The provider is never sent an amount, nor our team's internal reason (H1); the learner's emails go to the order's buyer_email, so a
// guest is told too.

type Conn = typeof Db
type Fact = {
  id: string; status: string; kind: string; asked_by: string; reason: string; amount_pence: number; asked_pence: number; provider_reply: string | null
  provider_decided_at: string | null; decided_at: string | null; decision_note: string | null; back_via: string | null; back_outside_pence: number | null
  failure_reason: string | null; asked_day: string; asked_for: boolean; ref: string; buyer_email: string | null; buyer_name: string; course: string; starts_on: string | null
  provider_id: string; provider: string; provider_suspended: boolean; date_cancelled: boolean; refund_email: string | null; owner_email: string | null; owner_first: string | null
}
// the start of a corrected refund-done, when an earlier one told the customer it went to their card (D1)
const CARD_DIDNT_GO = 'Your refund to your card didn’t go through, so we have paid you back another way.'
const pounds = (p: number) => `£${(p / 100).toFixed(2)}`
const firstOf = (name: string) => name.trim().split(/\s+/)[0] ?? ''
const dayWords = (ymd: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${ymd}T12:00:00Z`))

type Tx = Parameters<Parameters<Conn['transaction']>[0]>[0]
/** One email of one refund, once: under a lock on the refund, the template and what it was for, skipped when already logged. `send`
 *  gets the transaction, so a bell that goes with the email (refundOverdue.mts) is kept only with it. */
export async function once(db: Conn, f: Pick<Fact, 'id' | 'ref' | 'provider_id'>, template: string, what: string, to: string | null, send: (tx: Tx) => Promise<boolean>): Promise<boolean> {
  if (!to) return false
  const action = `email.${template.replace(/-/g, '_')}_sent`
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${action}:${f.id}:${what}`}))`)
      const [had] = await tx.execute(sql`select 1 from public.activity_log where target_type = 'refund' and target_id = ${f.id} and action = ${action} and metadata->>'what' = ${what} limit 1`)
      if (had) return false
      if (!(await send(tx))) {
        console.error(`refund emails: ${template} (${what}) for ${f.ref} could not be sent`)
        return false
      }
      await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: f.provider_id, action, targetType: 'refund', targetId: f.id, metadata: { what, order: f.ref }, ip: null })
      return true
    })
  } catch (e) {
    console.error(`refund emails: ${template} for ${f.ref}: ${(e as Error)?.message ?? 'error'}`)
    return false
  }
}
export const mail = (db: Conn, template: string, vars: Record<string, string>, to: string) => async () =>
  sendEmail(renderEmail(template, await wordsFor(db, template), vars, siteUrl, to))

/** Sends what a refund's state calls for, each email once. Never throws. */
export async function afterRefundChange(db: Conn, refundId: string): Promise<void> {
  try {
    const [f] = await db.execute<Fact>(sql`
      select r.id, r.status::text status, r.kind, r.asked_by, r.reason, r.amount_pence, r.asked_pence, r.provider_reply, r.provider_decided_at, r.decided_at, r.decision_note,
        r.back_via, r.back_outside_pence, r.failure_reason, (r.created_at at time zone 'Europe/London')::date::text asked_day,
        exists (select 1 from public.activity_log l where l.action = 'admin.refund_asked_for_customer' and l.metadata->>'refund' = r.id::text) asked_for,
        o.ref, o.buyer_email, o.buyer_name, o.course_title course, coalesce(k.starts_on, o.starts_on)::text starts_on, o.provider_id, g.name provider,
        g.status = 'suspended' provider_suspended, k.cancelled_at is not null date_cancelled, g.refund_email,
        (select u.email from public.organisation_members m join auth.users u on u.id = m.user_id where m.organisation_id = g.id and m.role = 'owner' and m.status = 'active' limit 1) owner_email,
        (select p.first_name from public.organisation_members m join public.profiles p on p.id = m.user_id where m.organisation_id = g.id and m.role = 'owner' and m.status = 'active' limit 1) owner_first
      from public.refunds r join public.orders o on o.id = r.order_id join public.organisations g on g.id = o.provider_id left join public.cohorts k on k.id = o.cohort_id
      where r.id = ${refundId}::uuid`)
    // a refund approved before refunds were automatic (back_via null: R1) was settled by hand and is never acted on again, so it sends
    // nothing, here or from the catch-up (architecture review R2: on release day its provider would otherwise hear of it days late)
    if (!f || (f.status === 'approved' && !f.back_via)) return
    const learner = { firstName: firstOf(f.buyer_name), course: f.course, reference: f.ref, provider: f.provider }
    // the provider's refund address, else its owner's (then greeted by name)
    const providerTo = f.refund_email || f.owner_email
    const providerVars = { firstName: f.refund_email ? '' : f.owner_first ?? '', provider: f.provider, reference: f.ref, course: f.course }
    const learnerAsked = f.asked_by === 'learner' && f.kind === 'refund'
    const providerAccepted = learnerAsked && f.provider_decided_at !== null && f.status !== 'rejected' && f.status !== 'withdrawn'
    const weDecided = f.decided_at !== null
    const instead = learnerAsked && weDecided && f.provider_decided_at === null

    // each email only while the refund is still in the state it is about (a late call, the catch-up, or messages out of order never
    // send news the refund has already moved past: architecture review, the five cases)
    if (learnerAsked && f.status === 'requested') {
      const answerBy = dayWords(answerByOf(f.asked_day, (await bankHolidays()).days))
      const intro = f.asked_for ? `As you asked us, we have asked ${f.provider} for a refund for you.` : `We have passed your refund request to ${f.provider}.`
      await once(db, f, 'refund-request-received', 'asked', f.buyer_email, mail(db, 'refund-request-received', { ...learner, reason: f.reason, answerBy, intro }, f.buyer_email!))
      await once(db, f, 'refund-requested', 'asked', providerTo, mail(db, 'refund-requested', { ...providerVars, date: f.starts_on ? dayWords(f.starts_on) : 'No date: self-paced, or to be arranged', learner: f.buyer_name, reason: f.reason, answerBy }, providerTo!))
    }
    if (providerAccepted && (f.status === 'accepted' || f.status === 'approved')) {
      const decision = `${f.provider} accepted your refund request (${pounds(f.amount_pence)}). ReadTraining is now processing it, and we will email you once it is on its way back.`
      await once(db, f, 'refund-decision', 'accepted', f.buyer_email, mail(db, 'refund-decision', { ...learner, decision, message: f.amount_pence < f.asked_pence ? f.provider_reply ?? '' : '' }, f.buyer_email!))
      // our refund admins, while it waits for our approval
      if (f.status === 'accepted') {
        await db.transaction(async (tx) => {
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`email.admin_refund_accepted_sent:${f.id}`}))`)
          const [had] = await tx.execute(sql`select 1 from public.activity_log where action = 'email.admin_refund_accepted_sent' and target_type = 'refund' and target_id = ${f.id} limit 1`)
          if (!had) await notifyAdmins(db, 'refunds', 'admin-refund-accepted', { provider: f.provider, reference: f.ref, course: f.course }, { action: 'email.admin_refund_accepted_sent', organisationId: f.provider_id, targetType: 'refund', targetId: f.id }, null)
        })
      }
    }
    if (learnerAsked && f.status === 'rejected') {
      await once(db, f, 'refund-decision', 'rejected', f.buyer_email, mail(db, 'refund-decision', { ...learner, decision: `${f.provider} didn’t accept your refund request. Their reply is below. If you disagree, contact us and we will look at it.`, message: f.provider_reply ?? '' }, f.buyer_email!))
    }
    if (learnerAsked && f.status === 'declined') {
      await once(db, f, 'refund-decision', 'declined', f.buyer_email, mail(db, 'refund-decision', { ...learner, decision: 'ReadTraining didn’t approve your refund request. Our reason is below. If you disagree, contact us.', message: f.decision_note ?? '' }, f.buyer_email!))
    }
    // approved instead of the provider: told while it is on its way (once refunded, refund-done says it all)
    if (instead && f.status === 'approved') {
      await once(db, f, 'refund-decision', 'approved', f.buyer_email, mail(db, 'refund-decision', { ...learner, decision: `ReadTraining approved your refund of ${pounds(f.amount_pence)}. We will email you once it is on its way back.`, message: f.decision_note ?? '' }, f.buyer_email!))
    }
    // the provider's refund address (Q1): no amount, no internal reason (H1)
    const why = f.date_cancelled ? 'as the date was cancelled' : f.provider_suspended ? 'as your provider account is suspended' : `as it wasn’t answered by ${dayWords(answerByOf(f.asked_day, (await bankHolidays()).days))}`
    if (instead && f.status === 'declined') {
      await once(db, f, 'refund-update', 'instead', providerTo, mail(db, 'refund-update', { ...providerVars, update: `ReadTraining decided the refund request on ${f.ref} for you, ${why}, and declined it.` }, providerTo!))
    } else if (instead && ['approved', 'refunded', 'failed'].includes(f.status)) {
      await once(db, f, 'refund-update', 'instead', providerTo, mail(db, 'refund-update', { ...providerVars, update: `ReadTraining decided the refund request on ${f.ref} for you, ${why}, and is refunding the customer.` }, providerTo!))
    }
    if (providerAccepted && f.status === 'declined') {
      await once(db, f, 'refund-update', 'declined', providerTo, mail(db, 'refund-update', { ...providerVars, update: `ReadTraining didn’t approve the refund you accepted on ${f.ref}, so the customer won’t be refunded.` }, providerTo!))
    }
    if (!learnerAsked && weDecided && ['approved', 'refunded', 'failed'].includes(f.status)) {
      const update = f.kind === 'cancel' ? `ReadTraining cancelled booking ${f.ref} and is refunding the customer.` : `ReadTraining is refunding the customer for booking ${f.ref}.`
      await once(db, f, 'refund-update', 'ours', providerTo, mail(db, 'refund-update', { ...providerVars, update }, providerTo!))
    }
    // the money is back: where it went, in the same words as the learner's page. Once per WAY it went (architecture review D1): a card
    // refund that succeeded, then failed, then was paid back another way, sends a second, corrected email; Try again succeeding after a
    // failure is the card again, so no second card email
    if (f.status === 'refunded') {
      const key = doneKeyOf({ backVia: f.back_via, outsidePence: f.back_outside_pence, amountPence: f.amount_pence, failureReason: f.failure_reason })
      const [toCard] = key === 'stripe' || key === 'mixed' ? [] : await db.execute(sql`select 1 from public.activity_log where action = 'email.refund_done_sent' and target_type = 'refund'
        and target_id = ${f.id} and metadata->>'what' in ('done_stripe', 'done_mixed') limit 1`)
      const where = `${toCard ? `${CARD_DIDNT_GO} ` : ''}${DONE_WORDS[key]}`
      await once(db, f, 'refund-done', `done_${key}`, f.buyer_email, mail(db, 'refund-done', { firstName: learner.firstName, course: f.course, reference: f.ref, amount: pounds(f.amount_pence), where }, f.buyer_email!))
    }
  } catch (e) {
    console.error(`refund emails for ${refundId}: ${(e as Error)?.message ?? 'error'}`)
  }
}

/** The daily job's catch-up: every refund that changed in the last `days` days, its emails sent if any is missing (each goes once). */
export async function catchUpRefundEmails(db: Conn, days = 2, limit = 300): Promise<number> {
  const rows = await db.execute<{ id: string }>(sql`
    select id from public.refunds
    where greatest(created_at, coalesce(provider_decided_at, created_at), coalesce(decided_at, created_at), coalesce(refunded_at, created_at)) > now() - make_interval(days => ${days})
    order by created_at limit ${limit}`)
  for (const r of rows) await afterRefundChange(db, r.id)
  return rows.length
}
