import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { sql } from '@readtraining/db'

import type { db as Db } from '../../lib/db.mjs'
import { allowed } from '../../lib/rateLimit.mjs'
import { offersPassword } from './account.mjs'
import { LATE_REFUND_OWED_SQL } from '../../lib/lateRefund.mjs'
import { REFUND_WHY_SQL, refundWhy } from './after.mjs'
import { FAILED_REASONS } from './emails.mjs'
import { GRACE_MINUTES } from './holds.mjs'
import { endLapsed, type Lapsed } from './tidy.mjs'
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
export type BookingState = 'confirming' | 'confirmed' | 'not_completed' | 'refunded' | 'refund_in_progress'
/**
 * The page's state from the payment's status. Pending is always still confirming, even once its hold has ended: its payment can still
 * go through until Stripe's payment is cancelled, so the page never says "not completed" while it could still be booked (F5, 16 Dec
 * 2026). A booking pending over the grace hour after its hold is `lapsed`: the page asks for it to be settled (settleLapsed below).
 */
export const stateOf = (status: string): BookingState =>
  status === 'paid' ? 'confirmed' : status === 'pending' ? 'confirming' : status === 'refunded' ? 'refunded' : 'not_completed'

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
// `lapsed`: still pending over the grace hour after its hold (its buyer walked away, or a payment is still clearing): the page asks
// for it to be settled now (checkout.settle), rather than wait for the daily tidy-up
// `refundReason`: why a refunded booking was refunded, in the words of its refund email
// `klarna`: paid with Klarna (M4-52), so the page says so rather than "Paid by card"
export type Booking = { ref: string; state: BookingState; lapsed: boolean; refundReason: string | null; refundedByHand: boolean; yours: boolean; setPassword: boolean; klarna: boolean; paidPence: number; walletPence: number; saverPence: number; lines: BookingLine[] }

const NOT_FOUND = () => new TRPCError({ code: 'NOT_FOUND', message: 'We can’t find this booking. Check the link in your email, or sign in to the account you booked with.' })

/**
 * A lapsed booking settled now (F5, 16 Dec 2026), so its page can say what really happened: its Stripe payment cancelled and the
 * booking ended ("not completed", and nothing can be taken later), or, paid at Stripe, booked or refunded by the late-payment rule.
 * It is the daily tidy-up's own step (tidy.mts endLapsed). The page asks once when it opens such a booking, then at most once a
 * minute per booking while it still confirms (a payment still clearing), never from its 3-second read; anything else does nothing.
 */
export async function settleLapsed(db: typeof Db, paymentId: string): Promise<void> {
  const [p] = await db.execute<Lapsed>(sql`
    select id, ref, stripe_payment_intent_id intent from public.payments
    where id = ${paymentId}::uuid and status = 'pending' and hold_expires_at < now() - make_interval(mins => ${GRACE_MINUTES})`)
  if (!p || !(await allowed('bookingSettle', p.id))) return
  await endLapsed(db, p)
}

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
  const [p] = await db.execute<{ id: string; ref: string; status: string; lapsed: boolean; refund_why: string | null; owed: boolean; by_hand: boolean; amount_pence: number; wallet_pence: number; mine: boolean; viewable: boolean }>(sql`
    select id, ref, status::text status, coalesce(hold_expires_at < now() - make_interval(mins => ${GRACE_MINUTES}), false) lapsed,
           ${REFUND_WHY_SQL} refund_why, ${LATE_REFUND_OWED_SQL} owed, amount_pence, wallet_pence,
           exists (select 1 from public.activity_log s where s.action = 'admin.late_refund_paid_another_way' and s.target_type = 'payment' and s.target_id = p.ref) by_hand,
           (buyer_user_id is not null and buyer_user_id = ${userId}::uuid) mine,
           (idempotency_key is not null and encode(sha256(convert_to('view:' || idempotency_key, 'UTF8')), 'hex') = ${input.view ?? null}) viewable
    from public.payments p where ref = ${input.ref}`)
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
    // a late payment's refund that Stripe failed, not yet paid back by our team (Q1-C): "Refund in progress", never a status of its own
    state: p.owed ? 'refund_in_progress' : stateOf(p.status),
    lapsed: p.status === 'pending' && p.lapsed,
    refundReason: p.status === 'refunded' || p.owed ? FAILED_REASONS[refundWhy(p.refund_why)] : null,
    // our team paid it back another way after Stripe couldn't (Q1-C): the page says so, never "to your card"
    refundedByHand: p.status === 'refunded' && p.by_hand,
    yours: p.mine,
    klarna: rows.some((r) => r.pay_method === 'bnpl'),
    setPassword: !p.mine && p.status === 'paid' && (await offersPassword(db, p.id)),
    paidPence: p.amount_pence,
    walletPence: p.wallet_pence,
    saverPence: lines.reduce((n, l) => n + l.saverPence, 0),
    lines,
  }
}
