import { sql } from '@readtraining/db'

import type { db as Db } from '../../lib/db.mjs'
import { addNotice, providerRecipients } from '../../lib/notifications.mjs'
import { mail, once } from './refundEmails.mjs'

// "Payout sent" (M5-27; the brief's emails; the user's Q2, 21 Dec: the owner and the finance roles): when a payout is really sent (a
// Stripe transfer saved as sent, or our team's Mark sent), each of the provider's owner and members who see money is emailed once
// (logged on the payout, per person), and the daily catch-up sends one the email service refused. The bell rings inside the step that
// marks it sent (payoutSentBell), never here, so a resend never rings it twice. Never for a payout that wasn't sent.

type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0]
const gbp = (pence: number) => `£${(pence / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** The bell, in the transaction that marks the payout sent (addNotice's rule: kept only with its change). */
export async function payoutSentBell(tx: Tx, w: { provider_id: string; ref: string; amount_pence: number }): Promise<void> {
  const [g] = await tx.execute<{ name: string }>(sql`select name from public.organisations where id = ${w.provider_id}::uuid`)
  await addNotice(tx, await providerRecipients(tx, w.provider_id, 'provider.finance.view'), { kind: 'provider.payout', title: `${g?.name ?? 'Your provider account'}: payout ${w.ref} of ${gbp(w.amount_pence)} sent`, link: `/provider/payouts/${encodeURIComponent(w.ref)}` })
}

/** After the commit of a payout sent: the email to each person who sees the provider's money, once each. Never throws. */
export async function afterPayoutSent(db: typeof Db, payoutId: string): Promise<void> {
  try {
    const [w] = await db.execute<{ id: string; ref: string; provider_id: string; provider: string; amount_pence: number; kind: string; status: string; sent_day: string | null }>(sql`
      select w.id, w.ref, w.provider_id, g.name provider, w.amount_pence, w.kind, w.status::text status,
        to_char((w.sent_at at time zone 'Europe/London')::date, 'YYYY-MM-DD') sent_day
      from public.payouts w join public.organisations g on g.id = w.provider_id where w.id = ${payoutId}::uuid`)
    if (!w || w.status !== 'sent') return
    const people = await providerRecipients(db, w.provider_id, 'provider.finance.view')
    if (!people.length) return
    const to = await db.execute<{ email: string; first_name: string | null }>(sql`
      select distinct on (lower(u.email)) u.email, p.first_name from auth.users u left join public.profiles p on p.id = u.id
      where u.id in (${sql.join(people.map((id) => sql`${id}::uuid`), sql`, `)}) and u.email is not null and u.deleted_at is null order by lower(u.email)`)
    const date = w.sent_day ? new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${w.sent_day}T12:00:00Z`)) : ''
    // by how it was sent: a Stripe transfer reaches the provider's Stripe account (Stripe then pays their bank on its own schedule);
    // a recorded one is our bank transfer
    const how = w.kind === 'transfer'
      ? `We sent ${gbp(w.amount_pence)} to your Stripe account on ${date} (payout ${w.ref}). Stripe pays it into your bank on your Stripe payout schedule.`
      : `We sent ${gbp(w.amount_pence)} by bank transfer on ${date} (payout ${w.ref}). It usually arrives within 2 working days.`
    const f = { id: w.id, ref: w.ref, provider_id: w.provider_id }
    for (const p of to)
      await once(db, f, 'payout-sent', p.email.toLowerCase(), p.email, mail(db, 'payout-sent', { firstName: p.first_name ?? '', provider: w.provider, total: gbp(w.amount_pence), reference: w.ref, how }, p.email), 'payout')
  } catch (e) {
    console.error(`payout sent email for ${payoutId}: ${(e as Error)?.message ?? 'error'}`)
  }
}

/** The daily catch-up: payouts sent in the last `days` days, their emails sent if any is missing (each person once). */
export async function catchUpPayoutEmails(db: typeof Db, days = 2): Promise<number> {
  const rows = await db.execute<{ id: string }>(sql`select id from public.payouts where status = 'sent' and sent_at > now() - make_interval(days => ${days}) order by sent_at`)
  for (const r of rows) await afterPayoutSent(db, r.id)
  return rows.length
}
