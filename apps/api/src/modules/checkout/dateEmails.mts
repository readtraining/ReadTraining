import { sql } from '@readtraining/db'

import type { db as Db } from '../../lib/db.mjs'
import { mail, once } from '../admin/refundEmails.mjs'
import { choicePath } from './dateChoice.mjs'

// The emails of a date the provider cancelled or changed (M5-43, plan §5; I-M1, I-M3). Each after the commit of its change, once per
// person (logged on the booking, `email.<template>_sent`, so our team's later Cancel email has its own key: I-M1), never throwing; the
// daily catch-up sends one the email service refused at the time (catchUpDateEmails, from the refund emails' catch-up).
//   - date-cancelled: the buyer of each booking waiting for its choice: the provider's reason (never our team's: H1), the choice and
//     its last day, the button to their choice page (no button without CHOICE_LINK_SECRET: "contact us");
//   - date-cancelled-learner: each other learner on it, no money and no link (the buyer chooses);
//   - payment-link-ended-date: the customer of each payment link the cancel ended (the M5-41 review's #5);
//   - booking-moved: the buyer, once per move (its new date); its learners get new joining instructions (M5-42);
//   - cohort-changed: each learner on a booked date whose joining link or the provider's notes changed (days, times and venue can't
//     change on a booked date: S4; never for the tutor, which no email shows: I-M3), once per change, keyed on the date's version.

type Conn = typeof Db
const day = (iso: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T12:00:00Z`))
const gbp = (pence: number) => `£${(pence / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const first = (name: string | null) => (name ?? '').trim().split(/\s+/)[0] ?? ''

/** After a date's cancel with bookings: the buyers, the other learners and the ended links' customers, each once. Never throws. */
export async function afterDateCancelled(db: Conn, cohortId: string): Promise<void> {
  try {
    const [k] = await db.execute<{ starts_on: string; reason: string | null; course: string; provider: string }>(sql`
      select k.starts_on::text starts_on, k.cancel_reason reason, c.title course, g.name provider
      from public.cohorts k join public.courses c on c.id = k.course_id join public.organisations g on g.id = c.organisation_id
      where k.id = ${cohortId}::uuid and k.cancelled_at is not null
        and exists (select 1 from public.activity_log l where l.action = 'cohort.cancelled_with_bookings' and l.target_id = k.id::text)`)
    if (!k) return
    const date = day(k.starts_on)
    const reason = k.reason ? `Their reason: ${k.reason}` : ''
    // the bookings waiting for their choice (one refunded or moved since gets nothing now)
    const orders = await db.execute<{ id: string; ref: string; provider_id: string; buyer_name: string | null; buyer_email: string | null; paid: number; given: number; deadline: string }>(sql`
      select o.id, o.ref, o.provider_id, o.buyer_name, o.buyer_email, (o.gross_pence - o.discount_pence)::int paid,
        (select -coalesce(sum(l.gross_pence - l.discount_pence), 0) from public.ledger_entries l where l.order_id = o.id and l.type in ('refund', 'cancel', 'dispute'))::int given,
        ((k.cancelled_at at time zone 'Europe/London')::date + 14)::text deadline
      from public.orders o join public.cohorts k on k.id = o.cohort_id
      where o.cohort_id = ${cohortId}::uuid and o.status in ('paid', 'part_refunded') order by o.created_at, o.id`)
    for (const o of orders) {
      const f = { id: o.id, ref: o.ref, provider_id: o.provider_id }
      const choice = choicePath(o.ref, o.id)
      const left = Math.max(0, o.paid - o.given)
      const by = day(o.deadline)
      const choose = o.paid <= 0
        ? `${choice ? 'Choose' : 'Contact us to choose'} another date by ${by}.`
        : `${choice ? 'Choose' : 'Contact us to choose'} a full refund of ${gbp(left)} or another date by ${by}. If you don’t choose by then, we refund you in full.`
      if (o.buyer_email) {
        await once(db, f, 'date-cancelled', o.buyer_email.toLowerCase(), o.buyer_email,
          mail(db, 'date-cancelled', { firstName: first(o.buyer_name), course: k.course, date, provider: k.provider, reason, reference: o.ref, choose, ...(choice ? { choice } : {}) }, o.buyer_email), 'order')
      }
      const learners = await db.execute<{ email: string; first_name: string }>(sql`
        select distinct on (lower(d.email)) d.email, d.first_name from public.order_delegates d where d.order_id = ${o.id}::uuid
          and lower(d.email) <> lower(coalesce(${o.buyer_email}, '')) order by lower(d.email)`)
      for (const l of learners) {
        await once(db, f, 'date-cancelled-learner', l.email.toLowerCase(), l.email,
          mail(db, 'date-cancelled-learner', { firstName: l.first_name, course: k.course, date, provider: k.provider, buyer: o.buyer_name || 'The person who booked it' }, l.email), 'order')
      }
    }
    // the payment links this cancel ended (checkout.link_ended_by_date names the date): their customers, nothing charged
    const links = await db.execute<{ id: string; ref: string; provider_id: string; buyer_name: string | null; buyer_email: string | null; sender: string }>(sql`
      select distinct on (p.id) o.id, o.ref, o.provider_id, o.buyer_name, coalesce(p.buyer_email, o.buyer_email) buyer_email, case when o.channel = 'staff' then 'ReadTraining' else coalesce(o.seller_name, g.name) end sender
      from public.activity_log l join public.payments p on p.ref = l.target_id join public.orders o on o.payment_id = p.id join public.organisations g on g.id = o.provider_id
      where l.action = 'checkout.link_ended_by_date' and l.metadata->>'cohort' = ${cohortId} order by p.id, o.created_at`)
    for (const p of links) {
      if (!p.buyer_email) continue
      await once(db, { id: p.id, ref: p.ref, provider_id: p.provider_id }, 'payment-link-ended-date', p.buyer_email.toLowerCase(), p.buyer_email,
        mail(db, 'payment-link-ended-date', { firstName: first(p.buyer_name), reference: p.ref, course: k.course, date, sender: p.sender }, p.buyer_email), 'order')
    }
  } catch (e) {
    console.error(`date cancelled emails for ${cohortId}: ${(e as Error)?.message ?? 'error'}`)
  }
}

/** After a booking moved to another date (M5-42): the buyer, once per move (keyed on its new date). Never throws. */
export async function afterOrderMoved(db: Conn, orderId: string): Promise<void> {
  try {
    const [o] = await db.execute<{ id: string; ref: string; provider_id: string; buyer_name: string | null; buyer_email: string | null; course: string; starts_on: string | null; cohort_id: string | null; refund: string | null }>(sql`
      select o.id, o.ref, o.provider_id, o.buyer_name, o.buyer_email, o.course_title course, o.starts_on::text starts_on, o.cohort_id,
        (select l.metadata->>'pounds' from public.activity_log l where l.action = 'order.moved' and l.target_id = o.ref and l.metadata->>'to' = o.cohort_id::text order by l.id desc limit 1) refund
      from public.orders o where o.id = ${orderId}::uuid and exists (select 1 from public.activity_log l where l.action = 'order.moved' and l.target_id = o.ref)`)
    if (!o?.buyer_email || !o.starts_on || !o.cohort_id) return
    const refund = o.refund ? ` We’re refunding you £${o.refund}, the difference in price; we’ll email you when it’s on its way.` : ''
    await once(db, { id: o.id, ref: o.ref, provider_id: o.provider_id }, 'booking-moved', o.cohort_id, o.buyer_email,
      mail(db, 'booking-moved', { firstName: first(o.buyer_name), course: o.course, reference: o.ref, date: day(o.starts_on), refund }, o.buyer_email), 'order')
  } catch (e) {
    console.error(`booking moved email for ${orderId}: ${(e as Error)?.message ?? 'error'}`)
  }
}

/** After a booked date's joining link or notes changed: each learner on it, once per change (keyed on the date's version). Never throws. */
export async function afterDateChanged(db: Conn, cohortId: string, changed: ('joinUrl' | 'details')[]): Promise<void> {
  if (!changed.length) return
  try {
    const [k] = await db.execute<{ starts_on: string; join_url: string | null; details: string | null; course: string; version: string }>(sql`
      select k.starts_on::text starts_on, k.join_url, k.details, c.title course, k.updated_at::text version
      from public.cohorts k join public.courses c on c.id = k.course_id where k.id = ${cohortId}::uuid and k.cancelled_at is null and k.ends_on >= current_date`)
    if (!k) return
    const changes = [
      ...(changed.includes('joinUrl') ? [k.join_url ? `The joining link is now ${k.join_url}` : 'The joining link has been taken off: the provider will send you a new one.'] : []),
      ...(changed.includes('details') ? [k.details ? `The provider’s notes now read: ${k.details}` : 'The provider’s notes have been taken off.'] : []),
    ].join('\n')
    // the learners on its paid bookings, whose order didn't leave the joining instructions off (M5-40's tick)
    const rows = await db.execute<{ id: string; ref: string; provider_id: string; email: string; first_name: string }>(sql`
      select o.id, o.ref, o.provider_id, d.email, d.first_name from public.orders o join public.order_delegates d on d.order_id = o.id
      where o.cohort_id = ${cohortId}::uuid and o.status in ('paid', 'part_refunded') and o.send_joining order by o.created_at, d.email`)
    for (const r of rows) {
      await once(db, { id: r.id, ref: r.ref, provider_id: r.provider_id }, 'cohort-changed', `${r.email.toLowerCase()}:${k.version}`, r.email,
        mail(db, 'cohort-changed', { firstName: r.first_name, course: k.course, date: day(k.starts_on), changes }, r.email), 'order')
    }
  } catch (e) {
    console.error(`date changed emails for ${cohortId}: ${(e as Error)?.message ?? 'error'}`)
  }
}

/** The daily catch-up: the last `days` days' cancelled dates, moves and changed dates, each email sent if it is missing. */
export async function catchUpDateEmails(db: Conn, days = 2): Promise<number> {
  const cancelled = await db.execute<{ id: string }>(sql`select distinct target_id id from public.activity_log where action = 'cohort.cancelled_with_bookings' and at > now() - make_interval(days => ${days})`)
  for (const c of cancelled) await afterDateCancelled(db, c.id)
  const moved = await db.execute<{ id: string }>(sql`select distinct o.id from public.activity_log l join public.orders o on o.ref = l.target_id where l.action = 'order.moved' and l.at > now() - make_interval(days => ${days})`)
  for (const m of moved) await afterOrderMoved(db, m.id)
  // the date's latest change of its joining link or notes in those days (the email is keyed on the date's version, so an earlier one sent is never sent again)
  const changed = await db.execute<{ id: string; fields: string[] }>(sql`
    select distinct on (target_id) target_id id, coalesce(array(select jsonb_array_elements_text(metadata->'changed')), '{}') fields from public.activity_log
    where action = 'cohort.updated' and metadata ? 'changed' and at > now() - make_interval(days => ${days}) order by target_id, id desc`)
  for (const c of changed) await afterDateChanged(db, c.id, c.fields.filter((x): x is 'joinUrl' | 'details' => x === 'joinUrl' || x === 'details'))
  return cancelled.length + moved.length + changed.length
}
