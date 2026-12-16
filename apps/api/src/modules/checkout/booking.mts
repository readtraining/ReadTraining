import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { sql } from '@readtraining/db'

import type { db as Db } from '../../lib/db.mjs'
import { offersPassword } from './account.mjs'
import { GRACE_MINUTES } from './holds.mjs'
import { extrasOf } from '../../lib/extras.mjs'
import type { FirstAidState } from '../me/bookings.mjs'

// A booking as its confirmation page shows it (M4-33 and M4-34: /checkout/confirmation?payment=<ref>&v=<code>). Read from the
// database, never from the browser's memory, so a reload, a 3-D Secure return or a link opened later shows the same thing, and the
// page can say "Confirming your payment…" until Stripe's webhook has marked it paid (M4-28).
// Who may read it: the signed-in buyer, or whoever holds its view code: the SHA-256 of "view:" and the payment attempt's secret key
// (payments.idempotency_key, which only the buyer's browser has; lib/checkoutAttempt.js works the same code out, and the booking
// email's link will carry it, M4-37). The code shows the booking, nothing more: it can't resume, replace or pay for it (that needs
// the key itself). Anyone else, or a reference that doesn't exist, gets the same "not found", so references can't be tried out.

type Writer = typeof Db | Parameters<Parameters<typeof Db.transaction>[0]>[0]

export const bookingInput = z.object({
  ref: z.string().regex(/^BK-\d{4}-\d{6}$/),
  view: z.string().regex(/^[0-9a-f]{64}$/).nullish(),
})

/** What the page shows: still confirming (paying, or Stripe's word not here yet), confirmed, not completed, or refunded (M15). */
export type BookingState = 'confirming' | 'confirmed' | 'not_completed' | 'refunded'
/**
 * The page's state from the payment's status. A booking still pending whose hold ended over GRACE_MINUTES ago (the daily tidy-up's
 * wait, tidy.mts) is not completed: nothing more is coming, though the job that ends it may not have run yet (QA 33-2).
 */
export const stateOf = (status: string, lapsed = false): BookingState =>
  status === 'paid' ? 'confirmed' : status === 'pending' ? (lapsed ? 'not_completed' : 'confirming') : status === 'refunded' ? 'refunded' : 'not_completed'

export type BookingLine = {
  title: string
  provider: string | null
  packageName: string | null
  packageIncludes: { id: number; name: string; dated: boolean }[] | null // what its package also included (M4-51)
  method: string | null
  startsOn: string | null
  endsOn: string | null
  place: string | null // the venue's town (or name), for a classroom date
  places: number
  paidPence: number // what this course cost after its discounts (before any wallet credit)
  saverPence: number
  // each learner with their first aid state (me/bookings.mts FirstAidState: booked, refunded, have, need, or null when not asked)
  learners: { name: string; firstAid: FirstAidState }[]
  // first aid bought for learners who needed it (decided 14 Dec 2026), each with its own reference
  extras: { ref: string; name: string; pricePence: number; learner: string | null; refunded: boolean }[]
}
// `setPassword`: booked without signing in, paid, and its account (made for it, M4-55) has no password yet: the page offers to email
// a link to set one
// `unsure`: not completed because its hold ran out, not because a card was refused: in the rare case Stripe took the money and we
// never heard (QA 31-1), the daily tidy-up still books or refunds it, so the page doesn't say nothing was charged
// `klarna`: paid with Klarna (M4-52), so the page says so rather than "Paid by card"
export type Booking = { ref: string; state: BookingState; unsure: boolean; yours: boolean; setPassword: boolean; klarna: boolean; paidPence: number; walletPence: number; saverPence: number; lines: BookingLine[] }

const NOT_FOUND = () => new TRPCError({ code: 'NOT_FOUND', message: 'We can’t find this booking. Check the link in your email, or sign in to the account you booked with.' })

/** The payment a caller may see (the signed-in buyer, or its view code), or NOT_FOUND: what the page and its actions check first. */
export async function bookingFor(db: Writer, input: z.infer<typeof bookingInput>, userId: string | null): Promise<{ id: string; mine: boolean }> {
  const [p] = await db.execute<{ id: string; mine: boolean; viewable: boolean }>(sql`
    select id, (buyer_user_id is not null and buyer_user_id = ${userId}::uuid) mine,
           (idempotency_key is not null and encode(sha256(convert_to('view:' || idempotency_key, 'UTF8')), 'hex') = ${input.view ?? null}) viewable
    from public.payments where ref = ${input.ref}`)
  if (!p || !(p.mine || p.viewable)) throw NOT_FOUND()
  return { id: p.id, mine: p.mine }
}

export async function loadBooking(db: Writer, input: z.infer<typeof bookingInput>, userId: string | null): Promise<Booking> {
  const [p] = await db.execute<{ id: string; ref: string; status: string; lapsed: boolean; amount_pence: number; wallet_pence: number; mine: boolean; viewable: boolean }>(sql`
    select id, ref, status::text status, coalesce(hold_expires_at < now() - make_interval(mins => ${GRACE_MINUTES}), false) lapsed, amount_pence, wallet_pence,
           (buyer_user_id is not null and buyer_user_id = ${userId}::uuid) mine,
           (idempotency_key is not null and encode(sha256(convert_to('view:' || idempotency_key, 'UTF8')), 'hex') = ${input.view ?? null}) viewable
    from public.payments where ref = ${input.ref}`)
  if (!p || !(p.mine || p.viewable)) throw NOT_FOUND()
  const rows = await db.execute<{ id: string; title: string; provider: string | null; package_name: string | null; package_includes: { id: number; name: string; dated: boolean }[] | null; pay_method: string; method: string | null; starts_on: string | null; ends_on: string | null; place: string | null; quantity: number; gross_pence: number; discount_pence: number; saver_pence: number; learners: { name: string; firstAid: FirstAidState }[] | null }>(sql`
    select o.id, o.course_title title, o.seller_name provider, o.package_name, o.package_includes, o.method::text pay_method, case when o.cohort_id is null then 'self-paced' else k.method::text end method,
           coalesce(k.starts_on, o.starts_on)::text starts_on, k.ends_on::text ends_on, coalesce(v.city, v.name) place,
           o.quantity, o.gross_pence, o.discount_pence, o.saver_pence,
           (select json_agg(json_build_object('name', d.first_name || ' ' || d.last_name, 'firstAid', case when x.id is not null then (case when x.refunded_at is null then 'booked' else 'refunded' end) else d.first_aid end) order by lower(d.first_name), lower(d.last_name), d.id)
              from public.order_delegates d left join public.order_extras x on x.delegate_id = d.id where d.order_id = o.id) learners
    from public.orders o left join public.cohorts k on k.id = o.cohort_id left join public.venues v on v.id = k.venue_id
    where o.payment_id = ${p.id}::uuid order by o.created_at, o.id`)
  const extras = await extrasOf(db, rows.map((r) => r.id))
  const lines = rows.map((r) => ({
    title: r.title, provider: r.provider, packageName: r.package_name, packageIncludes: r.package_includes ?? null, method: r.method, startsOn: r.starts_on, endsOn: r.ends_on, place: r.place,
    places: r.quantity, paidPence: r.gross_pence - r.discount_pence, saverPence: r.saver_pence, learners: r.learners ?? [],
    // first aid bought for learners who needed it, each with its reference (decided 14 Dec 2026)
    extras: (extras.get(r.id) ?? []).map((x) => ({ ref: x.ref, name: x.name, pricePence: x.pricePence, learner: x.learner, refunded: x.refunded })),
  }))
  return {
    ref: p.ref,
    state: stateOf(p.status, p.lapsed),
    unsure: p.status === 'pending' && p.lapsed,
    yours: p.mine,
    klarna: rows.some((r) => r.pay_method === 'bnpl'),
    setPassword: !p.mine && p.status === 'paid' && (await offersPassword(db, p.id)),
    paidPence: p.amount_pence,
    walletPence: p.wallet_pence,
    saverPence: lines.reduce((n, l) => n + l.saverPence, 0),
    lines,
  }
}
