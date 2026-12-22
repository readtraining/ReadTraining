import { sql } from '@readtraining/db'
import { choiceDeadline } from '../../lib/cancelledDate.mjs'

import { renderEmail, wordsFor } from '../../emails/templates.mjs'
import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { sendEmail } from '../../lib/email.mjs'
import { notifyAdmins } from '../../lib/notify.mjs'
import { DONE_FACTS, DONE_WORDS, doneKeyOf } from '../../lib/refundDone.mjs'
import { FAILURE_WORDS } from '../../lib/stripeRefund.mjs'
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
//   withdrawn                             → nothing (the learner did it)
//   failed                                → our refund admins: admin-refund-failed, once per failure (its refund.failed log line: a Stripe
//                                            message, a refusal at send time, a dispute covering part of it), so a second failure emails
//                                            again (OR-8); the learner hears nothing until it is paid ("Refund in progress" on their page)
// The provider is never sent an amount, nor our team's internal reason (H1); the learner's emails go to the order's buyer_email, so a
// guest is told too.

type Conn = typeof Db
type Fact = {
  id: string; status: string; kind: string; asked_by: string; reason: string; amount_pence: number; asked_pence: number; provider_reply: string | null
  provider_decided_at: string | null; decided_at: string | null; decision_note: string | null; back_via: string | null; back_outside_pence: number | null
  failure_reason: string | null; asked_day: string; asked_for: boolean; ref: string; buyer_email: string | null; buyer_name: string; course: string; starts_on: string | null
  provider_id: string; provider: string; provider_suspended: boolean; date_cancelled: boolean; refund_email: string | null; owner_email: string | null; owner_first: string | null
  by_dispute: boolean; wallet_lost: boolean; failure_log: string | null; failure_meta: Record<string, unknown> | null
}
// the start of a corrected refund-done, when an earlier one told the customer it went to their card (D1)
const CARD_DIDNT_GO = 'Your refund to your card didn’t go through, so we have paid you back another way.'
const pounds = (p: number) => `£${(p / 100).toFixed(2)}`
const firstOf = (name: string) => name.trim().split(/\s+/)[0] ?? ''
const dayWords = (ymd: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${ymd}T12:00:00Z`))

type Tx = Parameters<Parameters<Conn['transaction']>[0]>[0]
/** One email of one refund, once: under a lock on the refund, the template and what it was for, skipped when already logged. `send`
 *  gets the transaction, so a bell that goes with the email (refundOverdue.mts) is kept only with it. */
export async function once(db: Conn, f: Pick<Fact, 'id' | 'ref' | 'provider_id'>, template: string, what: string, to: string | null, send: (tx: Tx) => Promise<boolean>, target: 'refund' | 'order' | 'dispute' | 'payout' = 'refund'): Promise<boolean> {
  if (!to) return false
  const action = `email.${template.replace(/-/g, '_')}_sent`
  const targetId = target === 'order' ? f.ref : f.id
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${action}:${targetId}:${what}`}))`)
      const [had] = await tx.execute(sql`select 1 from public.activity_log where target_type = ${target} and target_id = ${targetId} and action = ${action} and metadata->>'what' = ${what} limit 1`)
      if (had) return false
      if (!(await send(tx))) {
        console.error(`refund emails: ${template} (${what}) for ${f.ref} could not be sent`)
        return false
      }
      await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: f.provider_id, action, targetType: target, targetId, metadata: { what, order: f.ref }, ip: null })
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
// Why a refund the rules made was made (M5-41/42), from its log line: a move's difference (the new date), or a cancelled date's full
// refund chosen by the customer or our team, or made after the 14 days (the last day to choose)
async function ruleOf(db: Conn, refundId: string): Promise<{ moved?: string; lapsed?: string; disputeRest?: boolean } | null> {
  const [m] = await db.execute<{ on: string | null }>(sql`select metadata->>'startsOn' "on" from public.activity_log where action = 'order.moved' and metadata->>'refund' = ${refundId} limit 1`)
  const dayOf = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T12:00:00Z`))
  if (m) return { moved: m.on ? dayOf(m.on) : 'another date' }
  const [c] = await db.execute<{ by: string | null; deadline: string | null }>(sql`
    select l.metadata->>'chosenBy' "by", ${choiceDeadline('o')}::text deadline
    from public.activity_log l join public.refunds r on r.id::text = l.metadata->>'refund' join public.orders o on o.id = r.order_id left join public.cohorts k on k.id = o.cohort_id
    where l.action = 'refund.date_cancelled' and l.metadata->>'refund' = ${refundId} limit 1`)
  if (!c) return null
  if (c.by === 'dispute_lost') return { disputeRest: true }
  return c.by === 'system' ? { lapsed: c.deadline ? dayOf(c.deadline) : 'the last day' } : {}
}

export async function afterRefundChange(db: Conn, refundId: string): Promise<void> {
  try {
    // a held payout whose bookings' cases are now all closed is flagged ready to release (the user, 22 Dec)
    {
      const [ord] = await db.execute<{ order_id: string }>(sql`select order_id from public.refunds where id = ${refundId}::uuid`)
      if (ord) {
        const { noteReadyToRelease } = await import('./payouts.mjs')
        await noteReadyToRelease(db as never, ord.order_id)
      }
    }
    const [f] = await db.execute<Fact>(sql`
      select r.id, r.status::text status, r.kind, r.asked_by, r.reason, r.amount_pence, r.asked_pence, r.provider_reply, r.provider_decided_at, r.decided_at, r.decision_note,
        r.back_via, r.back_outside_pence, r.failure_reason, (r.created_at at time zone 'Europe/London')::date::text asked_day,
        exists (select 1 from public.activity_log l where l.action = 'admin.refund_asked_for_customer' and l.metadata->>'refund' = r.id::text) asked_for,
        o.ref, o.buyer_email, o.buyer_name, o.course_title course, coalesce(k.starts_on, o.starts_on)::text starts_on, o.provider_id, g.name provider,
        g.status = 'suspended' provider_suspended, k.cancelled_at is not null date_cancelled, g.refund_email,
        (select u.email from public.organisation_members m join auth.users u on u.id = m.user_id where m.organisation_id = g.id and m.role = 'owner' and m.status = 'active' limit 1) owner_email,
        (select p.first_name from public.organisation_members m join public.profiles p on p.id = m.user_id where m.organisation_id = g.id and m.role = 'owner' and m.status = 'active' limit 1) owner_first,
        ${sql.raw(DONE_FACTS('r'))},
        -- the latest failure's log line (OR-8: one admin email per failure)
        (select max(l.id)::text from public.activity_log l where l.action = 'refund.failed' and l.metadata->>'refund' = r.id::text) failure_log,
        (select l.metadata from public.activity_log l where l.action = 'refund.failed' and l.metadata->>'refund' = r.id::text order by l.id desc limit 1) failure_meta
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
      await once(db, f, 'refund-decision', 'accepted', f.buyer_email, mail(db, 'refund-decision', { ...learner, decision, message: f.provider_reply ?? '' }, f.buyer_email!))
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
    // a refund the rules made (M5-41/42): why, from its own log line: chosen, after 14 days, or a move's difference
    const rule = f.asked_by === 'system' ? await ruleOf(db, f.id) : null
    if (!learnerAsked && weDecided && ['approved', 'refunded', 'failed'].includes(f.status)) {
      const update = f.kind === 'cancel' ? `ReadTraining cancelled booking ${f.ref} and is refunding the customer.`
        // the provider cancelled the date: refunded in full, or the difference on a cheaper date it moved to (review of M5-42, #4)
        : rule?.moved ? `Booking ${f.ref} moved to ${rule.moved} after you cancelled its date; the difference in price is refunded to the customer.`
        : f.asked_by === 'system' ? `Booking ${f.ref} is refunded in full because you cancelled its date.`
        : `ReadTraining is refunding the customer for booking ${f.ref}.`
      await once(db, f, 'refund-update', 'ours', providerTo, mail(db, 'refund-update', { ...providerVars, update }, providerTo!))
    }
    // a refund the rules made (a cancelled date: chosen, after 14 days, a move's difference, the rest after a dispute) that is approved but
    // not back yet: the buyer is told it has started, and how and when it reaches them (the journeys round, G1: a bank transfer otherwise
    // sends nothing until our team pays it). Once per refund; refund-done follows when it is back
    if (f.asked_by === 'system' && f.status === 'approved' && f.buyer_email) {
      const how = f.back_via === 'bank' ? 'We’ll send it to you by bank transfer, and email you when it’s on its way.'
        : 'It goes back to the card or account you paid with, and usually arrives within 5 to 10 working days. We’ll email you when it’s on its way.'
      await once(db, f, 'refund-started', 'started', f.buyer_email, mail(db, 'refund-started', { firstName: learner.firstName, course: f.course, reference: f.ref, amount: pounds(f.amount_pence), how }, f.buyer_email!))
    }
    // a failure (OR-8): our refund admins, once per failure line, while it is still failed; notifyAdmins logs only when it sent, so the
    // catch-up sends one the email service refused
    if (f.status === 'failed' && f.failure_log) {
      const what = `failed_${f.failure_log}`
      const m = f.failure_meta ?? {}
      const reason = f.failure_reason === 'dispute_partial' && m.covered
        ? `the customer’s bank returned £${m.covered} of it through a dispute: pay the remaining £${m.remaining} by hand`
        : FAILURE_WORDS[f.failure_reason ?? 'unknown'] ?? f.failure_reason ?? FAILURE_WORDS.unknown
      // a lost hand dispute's held refund asks our team to check first (the user 21 Dec), in its own words
      const template = f.failure_reason === 'dispute_check' ? 'admin-refund-check' : 'admin-refund-failed'
      const action = `email.${template.replace(/-/g, '_')}_sent`
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${action}:${f.id}:${what}`}))`)
        const [had] = await tx.execute(sql`select 1 from public.activity_log where action = ${action} and target_type = 'refund' and target_id = ${f.id} and metadata->>'what' = ${what} limit 1`)
        if (had) return
        await notifyAdmins(db, 'refunds', template, { ref: f.ref, provider: f.provider, amount: pounds(f.back_outside_pence ?? f.amount_pence), reason },
          { action, organisationId: f.provider_id, targetType: 'refund', targetId: f.id, metadata: { what, order: f.ref } }, null)
      })
    }
    // the money is back: where it went, in the same words as the learner's page. Once per WAY it went (architecture review D1): a card
    // refund that succeeded, then failed, then was paid back another way, sends a second, corrected email; Try again succeeding after a
    // failure is the card again, so no second card email
    if (f.status === 'refunded') {
      const key = doneKeyOf({ backVia: f.back_via, outsidePence: f.back_outside_pence, amountPence: f.amount_pence, failureReason: f.failure_reason, byDispute: f.by_dispute, walletLost: f.wallet_lost })
      const [toCard] = key === 'stripe' || key === 'mixed' || key === 'closed_mixed' ? [] : await db.execute(sql`select 1 from public.activity_log where action = 'email.refund_done_sent' and target_type = 'refund'
        and target_id = ${f.id} and metadata->>'what' in ('done_stripe', 'done_mixed', 'done_closed_mixed') limit 1`)
      // a refund the rules made says why first (M5-43): the customer chose it, 14 days passed, or their booking moved to a cheaper date
      const why = !rule ? '' : rule.moved ? 'Your booking moved to a cheaper date, so we refunded the difference. '
        : rule.disputeRest ? 'The provider cancelled the date, and after your bank’s decision on your dispute, we refunded the rest of your money. '
        : rule.lapsed ? `The provider cancelled the date, and as you didn’t choose by ${rule.lapsed}, we refunded you in full. ` : 'The provider cancelled the date, and you chose a full refund. '
      const where = `${why}${toCard ? `${CARD_DIDNT_GO} ` : ''}${DONE_WORDS[key]}`
      await once(db, f, 'refund-done', `done_${key}`, f.buyer_email, mail(db, 'refund-done', { firstName: learner.firstName, course: f.course, reference: f.ref, amount: pounds(f.amount_pence), where }, f.buyer_email!))
    }
  } catch (e) {
    console.error(`refund emails for ${refundId}: ${(e as Error)?.message ?? 'error'}`)
  }
}

/** After Stripe's dispute close is committed (P3F-1): the emails of each refund the lost dispute settled or left partly owed. */
export async function afterDisputeClosed(db: Conn, stripeDisputeId: string): Promise<void> {
  try {
    const rows = await db.execute<{ id: string }>(sql`select distinct l.metadata->>'refund' id from public.activity_log l
      where l.action in ('refund.settled_by_dispute', 'refund.failed') and l.metadata->>'stripeDispute' = ${stripeDisputeId} and l.metadata->>'refund' is not null`)
    for (const r of rows) await afterRefundChange(db, r.id)
  } catch (e) {
    console.error(`dispute close emails for ${stripeDisputeId}: ${(e as Error)?.message ?? 'error'}`)
  }
}

// ---- our team's Cancel (OR-2, the user 21 Dec) ---------------------------------------------------------------------------------
const dateOf = (startsOn: string | null, selfPaced: boolean) => (selfPaced ? 'self-paced' : startsOn ? dayWords(startsOn) : 'date to be arranged')
/** The money words of a cancellation, by how it goes back (its refund's back_via; none for a free booking: no money line). */
export function cancelMoneyWords(r: { via: string | null; amountPence: number; outsidePence: number; walletLost: boolean } | null): string {
  if (!r || r.amountPence <= 0) return ''
  const wallet = r.amountPence - r.outsidePence
  if (r.via === 'bank') return `We will send your refund of ${pounds(r.amountPence)} by bank transfer, and email you when it is on its way.`
  if (r.via === 'none') return r.walletLost ? `Your refund of ${pounds(r.amountPence)} was due back as ReadTraining wallet credit, which closed with your account.` : `Your refund of ${pounds(r.amountPence)} is back in your ReadTraining wallet, ready to use on your next booking.`
  if (wallet > 0) return `${r.walletLost ? `The ${pounds(wallet)} you paid with wallet credit closed with your account, and` : `${pounds(wallet)} is back in your ReadTraining wallet now, and`} ${pounds(r.outsidePence)} goes back to the card or account you paid with, which can take 5 to 10 working days to show.`
  return `Your refund of ${pounds(r.amountPence)} goes back to the card or account you paid with, and can take 5 to 10 working days to show.`
}
/** After our team cancels a booking (its commit): the buyer is told it is cancelled and how the money comes back, never our reason (H1);
 *  each learner on it who isn't the buyer, that their place is cancelled, with no money (as the booking emails split). Each once,
 *  logged on the order. Never throws. */
export async function afterCancel(db: Conn, orderId: string): Promise<void> {
  try {
    const [o] = await db.execute<{ id: string; ref: string; status: string; buyer_email: string | null; buyer_name: string; course: string; starts_on: string | null; self_paced: boolean; provider_id: string
      cancelled: boolean; via: string | null; amount_pence: number | null; outside_pence: number | null; wallet_lost: boolean }>(sql`
      select o.id, o.ref, o.status::text status, o.buyer_email, o.buyer_name, o.course_title course, coalesce(k.starts_on, o.starts_on)::text starts_on, coalesce(o.self_paced, false) self_paced, o.provider_id,
        exists (select 1 from public.activity_log l where l.action = 'admin.order_cancelled' and l.target_type = 'order' and l.target_id = o.ref) cancelled,
        c.back_via via, c.amount_pence, c.back_outside_pence outside_pence,
        exists (select 1 from public.activity_log s where s.action = 'refund.wallet_lost' and s.metadata->>'refund' = c.id::text) wallet_lost
      from public.orders o left join public.cohorts k on k.id = o.cohort_id
        left join lateral (select r.id, r.back_via, r.amount_pence, r.back_outside_pence from public.refunds r where r.order_id = o.id and r.kind = 'cancel' order by r.created_at desc limit 1) c on true
      where o.id = ${orderId}::uuid`)
    if (!o || o.status !== 'cancelled' || !o.cancelled) return
    const date = dateOf(o.starts_on, o.self_paced)
    const money = cancelMoneyWords(o.amount_pence ? { via: o.via, amountPence: o.amount_pence, outsidePence: o.outside_pence ?? 0, walletLost: o.wallet_lost } : null)
    const f = { id: o.id, ref: o.ref, provider_id: o.provider_id }
    await once(db, f, 'booking-cancelled', (o.buyer_email ?? '').toLowerCase(), o.buyer_email,
      mail(db, 'booking-cancelled', { firstName: firstOf(o.buyer_name), course: o.course, date, reference: o.ref, money, message: '' }, o.buyer_email!), 'order')
    const learners = await db.execute<{ email: string; first_name: string }>(sql`
      select distinct on (lower(d.email)) d.email, d.first_name from public.order_delegates d
      where d.order_id = ${o.id}::uuid and d.email is not null and lower(d.email) <> lower(coalesce(${o.buyer_email}, '')) order by lower(d.email), d.created_at`)
    for (const l of learners)
      await once(db, f, 'booking-place-cancelled', l.email.toLowerCase(), l.email,
        mail(db, 'booking-place-cancelled', { firstName: l.first_name, course: o.course, date, reference: o.ref, buyer: o.buyer_name }, l.email), 'order')
  } catch (e) {
    console.error(`cancel emails for ${orderId}: ${(e as Error)?.message ?? 'error'}`)
  }
}

// ---- the admins' alerts kept by an Important log line (OR-1, OR-4: the user 21 Dec) ----------------------------------------------
// Each is sent once per Stripe refund (its log line's metadata.stripe), after the commit that logged it, and again by the daily
// catch-up when the email service refused it (notifyAdmins logs only what it sent).
const ALERTS = {
  'refund.paid_twice': { template: 'admin-refund-paid-twice', sent: 'email.admin_refund_paid_twice_sent' },
  'checkout.late_refund_failed': { template: 'admin-late-refund-failed', sent: 'email.admin_late_refund_failed_sent' },
} as const
export async function sendAdminAlerts(db: Conn, o: { stripe?: string; days?: number } = {}): Promise<number> {
  let n = 0
  try {
    const lines = await db.execute<{ action: keyof typeof ALERTS; target_id: string; organisation_id: string | null; stripe: string; pounds: string | null; reason: string | null; why: string | null; provider: string | null }>(sql`
      select l.action, l.target_id, l.organisation_id, l.metadata->>'stripe' stripe, l.metadata->>'pounds' pounds, l.metadata->>'reason' reason, l.metadata->>'why' why,
        (select g.name from public.organisations g where g.id = l.organisation_id) provider
      from public.activity_log l
      where l.action in ('refund.paid_twice', 'checkout.late_refund_failed') and l.metadata->>'stripe' is not null
        and ${o.stripe ? sql`l.metadata->>'stripe' = ${o.stripe}` : sql`l.at > now() - make_interval(days => ${o.days ?? 2})`}
        and not exists (select 1 from public.activity_log e where e.action in ('email.admin_refund_paid_twice_sent', 'email.admin_late_refund_failed_sent')
          and e.target_type = 'stripe_refund' and e.target_id = l.metadata->>'stripe')
      order by l.id`)
    for (const l of lines) {
      const a = ALERTS[l.action]
      const vars: Record<string, string> = l.action === 'refund.paid_twice'
        ? { ref: l.target_id, provider: l.provider ?? 'its provider', amount: `£${l.pounds ?? '0.00'}` }
        : { ref: l.target_id, amount: `£${l.pounds ?? '0.00'}`, reason: FAILURE_WORDS[l.reason ?? 'unknown'] ?? l.reason ?? FAILURE_WORDS.unknown,
            what: l.why === 'other_payment' ? 'a second payment taken for a booking' : 'a booking that couldn’t be made' }
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${a.sent}:${l.stripe}`}))`)
        const [had] = await tx.execute(sql`select 1 from public.activity_log where action = ${a.sent} and target_type = 'stripe_refund' and target_id = ${l.stripe} limit 1`)
        if (!had && (await notifyAdmins(db, 'refunds', a.template, vars, { action: a.sent, organisationId: l.organisation_id, targetType: 'stripe_refund', targetId: l.stripe }, null))) n++
      })
    }
  } catch (e) {
    console.error(`admin alerts: ${(e as Error)?.message ?? 'error'}`)
  }
  return n
}

/** The daily job's catch-up: every refund that changed in the last `days` days, its emails sent if any is missing (each goes once).
 *  "Changed" includes a Stripe outcome or a failure logged since (a refund that fails days after its approval: OR-8). Also our team's
 *  cancellations (a free one has no refund) and the admins' alerts. */
export async function catchUpRefundEmails(db: Conn, days = 2, limit = 300): Promise<number> {
  const rows = await db.execute<{ id: string }>(sql`
    select r.id from public.refunds r
    where greatest(r.created_at, coalesce(r.provider_decided_at, r.created_at), coalesce(r.decided_at, r.created_at), coalesce(r.refunded_at, r.created_at)) > now() - make_interval(days => ${days})
      or exists (select 1 from public.activity_log l where l.action in ('refund.failed', 'refund.sent', 'refund.settled_by_dispute') and l.metadata->>'refund' = r.id::text and l.at > now() - make_interval(days => ${days}))
    order by r.created_at limit ${limit}`)
  for (const r of rows) await afterRefundChange(db, r.id)
  const cancelled = await db.execute<{ id: string }>(sql`
    select o.id from public.activity_log l join public.orders o on o.ref = l.target_id
    where l.action = 'admin.order_cancelled' and l.target_type = 'order' and l.at > now() - make_interval(days => ${days}) order by l.id limit ${limit}`)
  for (const o of cancelled) await afterCancel(db, o.id)
  await sendAdminAlerts(db, { days })
  // the dispute emails (M5-20): imported here, at call time, so neither module loads the other mid-way
  const { catchUpDisputeEmails } = await import('./disputeEmails.mjs')
  const disputed = await catchUpDisputeEmails(db, days, limit)
  // payouts sent (M5-27), the same way
  const { catchUpPayoutEmails } = await import('./payoutEmails.mjs')
  const paid = await catchUpPayoutEmails(db, days)
  // a cancelled date's, a move's and a changed date's emails (M5-43)
  const { catchUpDateEmails } = await import('../checkout/dateEmails.mjs')
  const dated = await catchUpDateEmails(db, days)
  return rows.length + cancelled.length + disputed + paid + dated
}
