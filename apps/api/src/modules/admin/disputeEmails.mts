import { sql } from '@readtraining/db'

import { BANK_REASON_WORDS, bankReasonWords, disputeMoneyOf } from '../../lib/disputeMoney.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { recordedPart } from '../../lib/recordedParts.mjs'
import { providerShareOf } from '../../lib/money.mjs'
import { addNotice, providerRecipients } from '../../lib/notifications.mjs'
import { notifyAdmins } from '../../lib/notify.mjs'
import { stripeMode } from '../../lib/stripe.mjs'
import { bankHolidays, subtractWorkingDays } from '../../lib/workingDays.mjs'
import { ukToday } from '../provider/courses.mjs'
import { mail, once } from './refundEmails.mjs'

// The dispute emails (M5-20; brief step 9 "dispute opened"; the user's Q2 and Q3, 21 Dec; the architect's plan §4, R1). ONE function,
// afterDisputeChange, reads a dispute row as it stands and sends what its state calls for, each once (logged on the row: target_type
// 'dispute', what 'opened' or 'closed_<outcome>'): every place that changes a dispute calls it after its commit (Stripe's dispute
// events in the webhook, our team's open and close), and the daily catch-up calls it again for disputes changed in the last two days.
// So a lost or late `created` still tells the provider while it is open, and a row first seen closed gets only "closed".
//
//   open   → the provider's dispute address (or the owner's): dispute-opened, our evidence date (the bank's less 2 working days) and
//            how to send it (none for a £0 row: already refunded, our team answers with the refund); the finance roles' bell;
//            our disputes admins: admin-dispute-opened, once per Stripe dispute (a hand one our team recorded itself)
//   closed → the provider: dispute-closed (won or lost), once per outcome; the bell
// No amount in either provider email (the booking-notice rule); the money words come from lib/disputeMoney.mts. Never throws.

type Conn = typeof Db
type Row = {
  id: string; order_id: string; status: string; amount_pence: number; stripe_dispute_id: string | null; stripe_reason: string | null; evidence_due: string
  ref: string; course: string; provider_id: string; provider: string; dispute_email: string | null; owner_email: string | null; owner_first: string | null
  paid_out: boolean; refund_on_hold: boolean; gross: number | null; discount: number | null; commission: number | null; lost_pence: number
  payment_ref: string | null; stripe_amount: number | null
}
const EVIDENCE_TO = 'info@readtraining.co.uk'
const dayWords = (ymd: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${ymd}T12:00:00Z`))

/** One dispute row's facts, as the emails, the list and the history read them (provider/disputes.mts reads the same SQL). */
export const DISPUTE_FACTS = sql`
  d.id, d.order_id, d.status::text status, d.amount_pence, d.stripe_dispute_id, d.stripe_reason, to_char(d.evidence_due, 'YYYY-MM-DD') evidence_due,
  o.ref, o.course_title course, o.provider_id, g.name provider, g.dispute_email,
  (select u.email from public.organisation_members m join auth.users u on u.id = m.user_id where m.organisation_id = g.id and m.role = 'owner' and m.status = 'active' limit 1) owner_email,
  (select p.first_name from public.organisation_members m join public.profiles p on p.id = m.user_id where m.organisation_id = g.id and m.role = 'owner' and m.status = 'active' limit 1) owner_first,
  -- paid out: the booking's purchase line went in a payout that was sent (or is being sent)
  exists (select 1 from public.ledger_entries l join public.payout_items i on i.ledger_entry_id = l.id join public.payouts w on w.id = i.payout_id
          where l.order_id = o.id and l.type = 'purchase' and (w.status = 'sent' or w.sending_at is not null)) paid_out,
  -- a refund waiting to go back through Stripe, held while a dispute is open (J1)
  exists (select 1 from public.refunds r where r.order_id = o.id and r.back_via = 'stripe' and ((r.status = 'approved' and r.stripe_refund_id is null and not ${recordedPart('r')}) or r.status = 'failed')) refund_on_hold,
  pl.gross_pence gross, pl.discount_pence discount, pl.commission_pence commission,
  (select -coalesce(sum(l.provider_pence), 0) from public.ledger_entries l where l.dispute_id = d.id and l.type = 'dispute')::int lost_pence,
  p.ref payment_ref,
  -- what the bank disputed (Stripe's own amount, kept on its lines), else what our rows hold
  coalesce((select max((l.metadata->>'stripeAmount')::numeric * 100)::int from public.activity_log l
              where l.action in ('stripe.dispute_opened', 'stripe.dispute_matched') and l.metadata->>'stripe' = d.stripe_dispute_id),
           (select sum(x.amount_pence) from public.disputes x where x.stripe_dispute_id = d.stripe_dispute_id))::int stripe_amount`
export const DISPUTE_FROM = sql`public.disputes d join public.orders o on o.id = d.order_id join public.organisations g on g.id = o.provider_id
  left join public.payments p on p.id = o.payment_id
  left join lateral (select l.gross_pence, l.discount_pence, l.commission_pence from public.ledger_entries l where l.order_id = o.id and l.type = 'purchase' order by l.id limit 1) pl on true`

/** The money words for a row (lib/disputeMoney.mts), with the provider's share at stake: a lost one's own ledger line, otherwise the
 *  payout hold's rule (providerShareOf) on the row's amount. */
export function moneyOfRow(r: Pick<Row, 'status' | 'amount_pence' | 'paid_out' | 'refund_on_hold' | 'gross' | 'discount' | 'commission' | 'lost_pence'>) {
  const purchase = r.gross === null ? null : { grossPence: r.gross, discountPence: r.discount ?? 0, feePence: 0, commissionPence: r.commission ?? 0, providerPence: 0 }
  const atStake = r.status === 'lost' ? r.lost_pence : purchase ? providerShareOf(purchase, r.amount_pence) : null
  return disputeMoneyOf({ status: r.status, amountPence: r.amount_pence, paidOut: r.paid_out, refundOnHold: r.refund_on_hold, atStakePence: atStake })
}

/** Sends what a dispute row's state calls for, each once. Never throws. */
export async function afterDisputeChange(db: Conn, disputeId: string): Promise<void> {
  try {
    const [r] = await db.execute<Row>(sql`select ${DISPUTE_FACTS} from ${DISPUTE_FROM} where d.id = ${disputeId}::uuid`)
    if (!r) return
    const to = r.dispute_email || r.owner_email
    const reason = bankReasonWords(r.stripe_reason) ?? 'raised with the customer’s bank'
    // one Stripe dispute covering several of this provider's bookings: ONE email and bell, listing them (the user, 22 Dec; outside
    // review #14), keyed on the Stripe dispute and the provider; a dispute our team recorded by hand stays one per booking
    const rows = r.stripe_dispute_id
      ? (await db.execute<Row>(sql`select ${DISPUTE_FACTS} from ${DISPUTE_FROM} where d.stripe_dispute_id = ${r.stripe_dispute_id} order by o.created_at, d.id`)).filter((x) => x.provider_id === r.provider_id && x.status === r.status)
      : [r]
    const all = rows.length ? rows : [r]
    const refs = all.map((x) => x.ref).join(', ')
    const money = all.length > 1 ? all.map((x) => `${x.ref}: ${moneyOfRow(x).words}`).join(' ') : moneyOfRow(r).words
    const base = { firstName: r.dispute_email ? '' : r.owner_first ?? '', provider: r.provider, reference: refs, course: [...new Set(all.map((x) => x.course))].join(', '), reason, money }
    const f = r.stripe_dispute_id ? { id: `${r.stripe_dispute_id}:${r.provider_id}`, ref: r.ref, provider_id: r.provider_id } : { id: r.id, ref: r.ref, provider_id: r.provider_id }
    const bell = (title: string) => async (tx: Parameters<Parameters<Conn['transaction']>[0]>[0]) =>
      addNotice(tx, await providerRecipients(tx, r.provider_id, 'provider.finance.view'), { kind: 'provider.dispute', title, link: `/provider/orders/${encodeURIComponent(r.ref)}` })
    // once per dispute (the Stripe dispute and provider, or the hand one) and what happened, under a lock, whether or not its email
    // went: the same words since this dispute opened (or closed) mean it already rang; an earlier dispute on the same bookings, with the
    // same words, doesn't count (pre-push review #3)
    const ids = `{${all.map((x) => x.id).join(',')}}`
    const bellOnce = (title: string, what: 'opened' | 'closed') => db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`bell:provider.dispute:${f.id}:${what}`}))`)
      const [had] = await tx.execute(sql`select 1 from public.notifications n where n.kind = 'provider.dispute' and n.title = ${title}
        and n.created_at >= (select min(${what === 'opened' ? sql`d.created_at` : sql`coalesce(d.closed_at, d.created_at)`}) from public.disputes d where d.id = any(${ids}::uuid[])) limit 1`)
      if (!had) await bell(title)(tx)
    })
    if (r.status === 'open') {
      // our evidence date: the bank's less 2 working days, "as soon as possible" once that has passed; none for a £0 row (already refunded)
      let evidence = 'We will answer the bank with the refund already made, so there is nothing you need to send.'
      if (all.some((x) => x.amount_pence > 0)) {
        const ours = subtractWorkingDays(r.evidence_due, 2, (await bankHolidays()).days)
        const by = ours < ukToday() ? 'as soon as possible' : `by ${dayWords(ours)}`
        evidence = `Please send us your evidence ${by}: email ${EVIDENCE_TO} with ${refs} in the subject. Helpful evidence: your terms as the customer accepted them, attendance or completion records, and your messages with the customer. We send it to the bank for you.`
      }
      await once(db, f, 'dispute-opened', 'opened', to, async () => mail(db, 'dispute-opened', { ...base, evidence }, to!)(), 'dispute')
      // the bell rings even when there is no address to email (the user, 22 Dec), once
      await bellOnce(`${r.provider}: the payment for ${refs} is disputed`, 'opened')
      // our disputes admins, once per Stripe dispute (one our team recorded by hand it already knows of)
      if (r.stripe_dispute_id) {
        const sid = r.stripe_dispute_id
        await db.transaction(async (tx) => {
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`email.admin_dispute_opened_sent:${sid}`}))`)
          const [had] = await tx.execute(sql`select 1 from public.activity_log where action = 'email.admin_dispute_opened_sent' and target_type = 'stripe_dispute' and target_id = ${sid} limit 1`)
          if (had) return
          await notifyAdmins(db, 'disputes', 'admin-dispute-opened', {
            payment: r.payment_ref ?? r.ref, amount: `£${((r.stripe_amount ?? r.amount_pence) / 100).toFixed(2)}`, reason: BANK_REASON_WORDS[r.stripe_reason ?? ''] ?? reason,
            due: dayWords(r.evidence_due), provider: r.provider, stripeUrl: `https://dashboard.stripe.com/${stripeMode === 'live' ? '' : 'test/'}disputes/${sid}`,
          }, { action: 'email.admin_dispute_opened_sent', organisationId: r.provider_id, targetType: 'stripe_dispute', targetId: sid }, null)
        })
      }
    } else if (r.status === 'won' || r.status === 'lost') {
      // a held payout whose bookings' cases are now all closed is flagged ready to release (the user, 22 Dec)
      const { noteReadyToRelease } = await import('./payouts.mjs')
      await noteReadyToRelease(db as never, r.order_id)
      // a booking waiting for its choice after the provider cancelled the date (outside review #3): won, the customer's choice email
      // again with a fresh 14 days; lost, the booking closed and the customer told
      const { afterChoiceClosed, afterDisputeWonOnWaiting } = await import('../checkout/dateEmails.mjs')
      if (r.status === 'won') await afterDisputeWonOnWaiting(db, r.order_id, r.id)
      else {
        // the rest of a partly lost one refunded by the rule (the review of 8dcb5a9): its card part to Stripe now (the nightly retry sends
        // one that can't go), then its refund emails; nothing left: the booking closed, and the customer told
        const [rest] = await db.execute<{ id: string }>(sql`select (metadata->>'refund') id from public.activity_log where action = 'refund.date_cancelled' and metadata->>'dispute' = ${r.id} limit 1`)
        if (rest?.id) {
          const { sendRefund } = await import('./refundSend.mjs')
          const { afterRefundChange } = await import('./refundEmails.mjs')
          const [f] = await db.execute<{ back_via: string | null; outside: number | null; status: string }>(sql`select back_via, back_outside_pence outside, status::text status from public.refunds where id = ${rest.id}::uuid`)
          if (f?.status === 'approved' && f.back_via === 'stripe' && (f.outside ?? 0) > 0) await sendRefund(db as never, rest.id, { wait: false })
          await afterRefundChange(db as never, rest.id)
        } else await afterChoiceClosed(db, r.order_id)
      }
      const won = r.status === 'won'
      await once(db, f, 'dispute-closed', `closed_${r.status}`, to, async () => mail(db, 'dispute-closed', { ...base, outcome: won ? 'the bank decided in your favour' : 'the bank decided for the customer' }, to!)(), 'dispute')
      await bellOnce(`${r.provider}: the dispute on ${refs} was ${won ? 'won' : 'lost'}`, 'closed')
    }
  } catch (e) {
    console.error(`dispute emails for ${disputeId}: ${(e as Error)?.message ?? 'error'}`)
  }
}

/** After a Stripe dispute event's commit: each of its rows. */
export async function afterStripeDispute(db: Conn, stripeDisputeId: string): Promise<void> {
  try {
    const rows = await db.execute<{ id: string }>(sql`select id from public.disputes where stripe_dispute_id = ${stripeDisputeId} order by created_at, id`)
    for (const r of rows) await afterDisputeChange(db, r.id)
    // Stripe reported a dispute on bookings our team had already marked lost by hand (stripe.dispute_already_lost): the disputes
    // admins, once per Stripe dispute, to check the amounts in Stripe (the user, 22 Dec)
    const lostBefore = await db.execute<{ ref: string; organisation_id: string | null }>(sql`
      select target_id ref, organisation_id from public.activity_log where action = 'stripe.dispute_already_lost' and metadata->>'stripe' = ${stripeDisputeId} order by id`)
    if (lostBefore.length) {
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`email.admin_dispute_already_lost_sent:${stripeDisputeId}`}))`)
        const [had] = await tx.execute(sql`select 1 from public.activity_log where action = 'email.admin_dispute_already_lost_sent' and target_type = 'stripe_dispute' and target_id = ${stripeDisputeId} limit 1`)
        if (!had) await notifyAdmins(db, 'disputes', 'admin-dispute-already-lost', { stripe: stripeDisputeId, refs: lostBefore.map((x) => x.ref).join(', ') },
          { action: 'email.admin_dispute_already_lost_sent', organisationId: lostBefore[0].organisation_id, targetType: 'stripe_dispute', targetId: stripeDisputeId }, null)
      })
    }
    // Stripe says won on one our team marked lost (review of Phase 4, #4): the disputes admins, once per dispute row
    const wrong = await db.execute<{ dispute: string; ref: string; organisation_id: string | null; pounds: string }>(sql`
      select l.metadata->>'dispute' dispute, l.target_id ref, l.organisation_id, l.metadata->>'pounds' pounds from public.activity_log l
      where l.action = 'stripe.dispute_won_after_lost' and l.metadata->>'stripe' = ${stripeDisputeId}`)
    for (const w of wrong)
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`email.admin_dispute_won_after_lost_sent:${w.dispute}`}))`)
        const [had] = await tx.execute(sql`select 1 from public.activity_log where action = 'email.admin_dispute_won_after_lost_sent' and target_type = 'dispute' and target_id = ${w.dispute} limit 1`)
        if (!had) await notifyAdmins(db, 'disputes', 'admin-dispute-won-after-lost', { ref: w.ref, amount: `£${w.pounds}` }, { action: 'email.admin_dispute_won_after_lost_sent', organisationId: w.organisation_id, targetType: 'dispute', targetId: w.dispute }, null)
      })
  } catch (e) {
    console.error(`dispute emails for ${stripeDisputeId}: ${(e as Error)?.message ?? 'error'}`)
  }
}

/** The daily catch-up: disputes opened or closed in the last `days` days, or that Stripe moved on since. */
export async function catchUpDisputeEmails(db: Conn, days = 2, limit = 300): Promise<number> {
  const rows = await db.execute<{ id: string }>(sql`
    select d.id from public.disputes d
    where greatest(d.created_at, coalesce(d.closed_at, d.created_at)) > now() - make_interval(days => ${days})
      or (d.stripe_dispute_id is not null and exists (select 1 from public.activity_log l where l.target_type = 'stripe_dispute' and l.target_id = d.stripe_dispute_id and l.at > now() - make_interval(days => ${days})))
    order by d.created_at limit ${limit}`)
  for (const r of rows) await afterDisputeChange(db, r.id)
  return rows.length
}
