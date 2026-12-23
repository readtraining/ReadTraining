import { sql } from '@readtraining/db'

import type { db as Db } from '../../lib/db.mjs'
import { addNotice, providerRecipients } from '../../lib/notifications.mjs'
import { accountForBookingSoon, accountForOrder } from './account.mjs'
import { sendBookingEmails, sendLinkCancelled, sendLinkEmail, sendLinkEnded, sendPaymentFailedEmail, sendStaffBookingEmails, type FailedWhy } from './emails.mjs'
import { declinesSince, isLinkSql, LINK_MAX_DECLINES, resendsOf } from './linkRules.mjs'
import { notifyAdmins } from '../../lib/notify.mjs'
import { courseSummary, deadlineText } from './emails.mjs'

// What follows a change to a booking's payment, after the commit that made it (CLAUDE.md: emails go after the commit, and a failed
// one never undoes a booking). Called by Stripe's webhook (paid, refunded, a card refused, a payment cancelled), a £0 booking at
// Pay, and the daily tidy-up (settled, or ended). It looks at the booking as it is now, so each caller needs no rules of its own:
//   - paid: a booking made without signing in goes into its email's account (M4-55, account.mts), then the bell (M4-45: the
//     buyer's "Booking confirmed" and each provider's "new booking", as a staff booking gives, QA 45-1), then the booking emails:
//     the buyer's confirmation and receipt, each learner's joining instructions, each provider's notice (M4-37 to M4-39);
//   - refunded in full because it could no longer be made (paid after its places went, a replaced attempt, its wallet credit given
//     back, the wrong amount): "we've refunded your payment" (M4-40);
//   - ended unpaid after a card was refused (cancelled after too many, or its hold ran out after one): "your booking wasn't
//     completed", with a link back to the basket (M4-40). Never on a first refused card while the learner may still try another,
//     and never for a checkout simply left (no card refused): nothing failed there.
// Each email goes once whatever calls this, and how often (emails.mts). Never throws.

const REFUND_WHY: FailedWhy[] = ['places_gone', 'cancelled', 'wallet_returned', 'wrong_amount', 'learner_booked', 'date_changed']
/** Why a refunded booking was refunded, from its refund's log line's `why` (an unknown one reads as cancelled). */
export const refundWhy = (logged: string | null): FailedWhy => ((REFUND_WHY as string[]).includes(logged ?? '') ? (logged as FailedWhy) : 'cancelled')
/** That log line's `why`, as SQL, for the payment `p` (the emails here and the booking's page, booking.mts, read the same one). */
export const REFUND_WHY_SQL = sql<string | null>`(select a.metadata->>'why' from public.activity_log a where a.target_type = 'payment' and a.target_id = p.ref
  and a.action in ('checkout.late_refunded', 'checkout.payment_mismatch') and coalesce(a.metadata->>'why', '') <> 'other_payment'
  order by a.id desc limit 1)`

/** What the booking's state now calls for (pure: after.test.mts). `lateRefund`: its payment reached us late and we refunded it (or
 *  tried: Q1-A), so it was charged: never "your card was declined, nothing was charged", even after an earlier refused card. A payment
 *  link (M5-38, `link`): ended unpaid at its deadline (failed) says the link ended, never "back to your basket" (there is none); one its
 *  sender cancelled (`linkCancelled`) says it was cancelled and nothing was charged (decision B, the user 23 Dec); one ended because its
 *  date was cancelled has its own email (dateEmails.mts); one still waiting gets its link email (sent when it was made, and again by
 *  the catch-up if refused then). */
export function nextStep(b: { status: string; declines: number; cancelledAfterDeclines: boolean; refundWhy: string | null; lateRefund?: boolean; link?: boolean; linkCancelled?: boolean }):
  | { do: 'booked' }
  | { do: 'failed'; why: FailedWhy }
  | { do: 'link_ended' }
  | { do: 'link_cancelled' }
  | { do: 'link_waiting' }
  | { do: 'nothing' } {
  if (b.status === 'paid') return { do: 'booked' }
  if (b.status === 'refunded') return { do: 'failed', why: refundWhy(b.refundWhy) }
  if (b.lateRefund) return { do: 'nothing' }
  if (b.link) return b.status === 'failed' ? { do: 'link_ended' } : b.status === 'pending' ? { do: 'link_waiting' } : b.status === 'cancelled' && b.linkCancelled ? { do: 'link_cancelled' } : { do: 'nothing' }
  if (b.status === 'cancelled' && b.cancelledAfterDeclines) return { do: 'failed', why: 'too_many_declines' }
  if (b.status === 'failed' && b.declines > 0) return { do: 'failed', why: 'declined' }
  return { do: 'nothing' }
}

export async function afterPayment(db: typeof Db, paymentId: string): Promise<void> {
  try {
    await accountForBookingSoon(db, paymentId)
    const [b] = await db.execute<{ ref: string; status: string; after_declines: boolean; refund_why: string | null; late_refund: boolean; link: boolean; link_cancelled: boolean }>(sql`
      select p.ref, p.status::text status,
             exists (select 1 from public.activity_log a where a.target_type = 'payment' and a.target_id = p.ref and a.action = 'checkout.cancelled_after_declines') after_declines,
             ${REFUND_WHY_SQL} refund_why,
             exists (select 1 from public.activity_log a where a.target_type = 'payment' and a.target_id = p.ref and a.action in ('checkout.late_refunded', 'checkout.late_refund_failed')) late_refund,
             ${isLinkSql(sql`p.id`)} link,
             -- its sender cancelled the link (the provider's or our team's Cancel), never a date's cancel ending it
             exists (select 1 from public.activity_log a where a.target_type = 'payment' and a.target_id = p.ref and a.action in ('provider.order_cancelled', 'admin.order_link_cancelled')) link_cancelled
      from public.payments p where p.id = ${paymentId}::uuid`)
    if (!b) return
    // refused cards counted one way everywhere (linkRules.mts: since the link was last resent)
    const declines = await declinesSince(db, b.ref)
    const step = nextStep({ status: b.status, declines, cancelledAfterDeclines: b.after_declines, refundWhy: b.refund_why, lateRefund: b.late_refund, link: b.link, linkCancelled: b.link_cancelled })
    if (step.do === 'link_waiting') {
      await sendLinkEmail(db, paymentId, 'payment-link', await resendsOf(db, b.ref))
      // our team's link that stopped taking cards (five declined, decision 3): the admins who book for customers, once per round
      if (declines >= LINK_MAX_DECLINES) await tellLinkStopped(db, paymentId, b.ref, await resendsOf(db, b.ref))
    }
    if (step.do === 'link_ended') await sendLinkEnded(db, paymentId)
    if (step.do === 'link_cancelled') await sendLinkCancelled(db, paymentId)
    if (step.do === 'booked') {
      await notifyBooked(db, paymentId).catch((e) => console.error(`booking notices for ${paymentId}: ${(e as Error)?.message ?? 'error'}`))
      await sendBookingEmails(db, paymentId)
    }
    if (step.do === 'failed') await sendPaymentFailedEmail(db, paymentId, step.why)
  } catch (e) {
    console.error(`after payment ${paymentId}: ${(e as Error)?.message ?? 'error'}`)
  }
}

/**
 * The daily job's catch-up (code review, 8 Dec): bookings that changed in the last `days` days (paid, refunded, or ended) go
 * through afterPayment again (and bookings our team made in those days through afterStaffBooking), so an email the email service refused at the time (or a step cut short) is sent now. Each email and
 * notice goes once (`once` in emails.mts, the notices' own check), so what was sent is never sent again. Called by the daily job on
 * the live site only (the daily job's emails step, modules/jobs/daily.mts), never by the dev command. Returns how many bookings were looked at.
 */
export async function catchUpAfterPayment(db: typeof Db, days = 2, limit = 300): Promise<number> {
  const rows = await db.execute<{ id: string }>(sql`
    select id from public.payments p where updated_at > now() - make_interval(days => ${days})
      and (status::text in ('paid', 'refunded', 'failed', 'cancelled')
        -- a payment link still waiting (M5-38): its link email, if the email service refused it when it was made or resent
        or (status = 'pending' and hold_expires_at > now() and ${isLinkSql(sql`p.id`)}))
      order by updated_at limit ${limit}`)
  for (const r of rows) await afterPayment(db, r.id)
  // bookings our team made in the same days (their emails, and the account for a new email, each once): our team's and paid outside
  // Stripe (M5-47, architecture review C1). A staff payment link has a payment, so it goes through afterPayment above, never here too
  const staff = await db.execute<{ id: string }>(sql`
    select o.id from public.orders o where o.channel = 'staff' and o.payment_id is null and o.status = 'paid'
      and o.created_at > now() - make_interval(days => ${days})
      -- only bookings made with their learners (architecture review G7): one booked before learners were asked is never emailed now
      and exists (select 1 from public.order_delegates d where d.order_id = o.id)
    order by o.created_at limit ${limit}`)
  for (const r of staff) await afterStaffBooking(db, r.id)
  return rows.length + staff.length
}

/**
 * After a booking our team made (Admin › Orders › Book for a customer, decided 15 Dec 2026), the same as a paid online booking: into
 * its email's account (made for a new email, no password), the buyer's bell when that account is new to it (the booking itself rang
 * an existing one's), then the three booking emails, each once. After the commit; never throws, never undoes the booking.
 */
export async function afterStaffBooking(db: typeof Db, orderId: string): Promise<void> {
  try {
    const linked = await accountForOrder(db, orderId).catch((e) => {
      console.error(`booking account for order ${orderId}: ${(e as Error)?.message ?? 'error'}`)
      return null
    })
    if (linked) {
      await db.transaction(async (tx) => {
        const [o] = await tx.execute<{ ref: string; title: string; starts_on: string | null }>(sql`select ref, course_title title, starts_on::text starts_on from public.orders where id = ${orderId}::uuid`)
        const link = `/account/bookings/${o.ref}`
        const [had] = await tx.execute(sql`select 1 from public.notifications where kind = 'learner.booking' and link = ${link} limit 1`)
        const when = o.starts_on ? ` on ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${o.starts_on}T00:00:00Z`))}` : ''
        if (!had) await addNotice(tx, linked, { kind: 'learner.booking', title: `Booking confirmed: ${o.title}${when}`, link })
      }).catch((e) => console.error(`booking notice for order ${orderId}: ${(e as Error)?.message ?? 'error'}`))
    }
    await sendStaffBookingEmails(db, orderId)
  } catch (e) {
    console.error(`after staff booking ${orderId}: ${(e as Error)?.message ?? 'error'}`)
  }
}

// The bell for a paid online booking (M4-45, lib/notifications.mts), each order once however often this runs (a lock on the payment,
// then a notice already there for the order is left as it is): the buyer's account, "Booking confirmed: …" (a guest's, made for the
// booking, too), and the provider's team members who see orders, "…: new booking … booked online". The same words and pages as a
// staff booking's (admin/money.mts).
async function notifyBooked(db: typeof Db, paymentId: string) {
  await db.transaction((tx) => ringBooked(tx, paymentId))
}

// how the provider's bell says a booking was made: online, by phone (the provider's own New order, M5-37), or by our team (our team's
// payment link: its orders have a payment, so they come here; our team's invoice and free bookings ring in admin/money.mts book)
export const BOOKED_HOW: Record<string, string> = { online: 'booked online', provider: 'booked by phone', staff: 'made by our team' }

/**
 * The bell for a paid booking's orders, inside the caller's transaction (a provider's free order rings with the order itself, M5-37;
 * every other paid booking rings from afterPayment). Each order once: under a lock on the payment, an order whose notice is already
 * there is left as it is.
 */
export async function ringBooked(tx: Parameters<Parameters<typeof Db.transaction>[0]>[0], paymentId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`notices:${paymentId}`}))`)
  const rows = await tx.execute<{ ref: string; buyer: string | null; provider_id: string; provider: string; title: string; starts_on: string | null; quantity: number; channel: string }>(sql`
    select o.ref, p.buyer_user_id buyer, o.provider_id, g.name provider, o.course_title title, o.starts_on::text starts_on, o.quantity, o.channel
    from public.orders o join public.payments p on p.id = o.payment_id join public.organisations g on g.id = o.provider_id
    where o.payment_id = ${paymentId}::uuid and o.status = 'paid' order by o.created_at, o.id`)
  for (const o of rows) {
    const when = o.starts_on ? ` on ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${o.starts_on}T00:00:00Z`))}` : ''
    const had = async (kind: string, link: string) => (await tx.execute(sql`select 1 from public.notifications where kind = ${kind} and link = ${link} limit 1`)).length > 0
    const mine = `/account/bookings/${o.ref}`
    if (o.buyer && !(await had('learner.booking', mine))) await addNotice(tx, o.buyer, { kind: 'learner.booking', title: `Booking confirmed: ${o.title}${when}`, link: mine })
    const theirs = `/provider/orders/${o.ref}`
    if (!(await had('provider.booking', theirs))) {
      await addNotice(tx, await providerRecipients(tx, o.provider_id, 'provider.orders.view'), {
        kind: 'provider.booking',
        title: `${o.provider}: new booking ${o.ref} for ${o.title}${when}, ${o.quantity} ${o.quantity === 1 ? 'place' : 'places'}, ${BOOKED_HOW[o.channel] ?? BOOKED_HOW.online}`,
        link: theirs,
      })
    }
  }
}

// Our team's payment link stopped taking cards (M5-38, decision 3): the admins who book for customers are emailed once for each round
// of refusals (a Resend starts a new one); a provider's own link tells its team by the bell instead (paid.mts). After the commit.
async function tellLinkStopped(db: typeof Db, paymentId: string, ref: string, round: number) {
  const action = 'email.admin_link_declined_sent'
  await db.transaction(async (tx) => {
    const [o] = await tx.execute<{ staff: boolean; titles: string[]; hold: string | null }>(sql`
      select bool_or(o.channel = 'staff') staff, array_agg(o.course_title order by o.created_at) titles, min(p.hold_expires_at) hold
      from public.orders o join public.payments p on p.id = o.payment_id where o.payment_id = ${paymentId}::uuid`)
    if (!o?.staff) return
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${action}:${ref}:${round}`}))`)
    // one line a round (notifyAdmins writes it once sent): round n is told when there are fewer than n + 1
    const [told] = await tx.execute<{ n: number }>(sql`select count(*)::int n from public.activity_log where action = ${action} and target_type = 'payment' and target_id = ${ref}`)
    if ((told?.n ?? 0) > round) return
    await notifyAdmins(db, 'orders.book', 'admin-link-declined', { reference: ref, course: courseSummary(o.titles), deadline: o.hold ? deadlineText(o.hold) : '' }, { action, targetType: 'payment', targetId: ref }, null)
  }).catch((e) => console.error(`link stopped ${ref}: could not tell our team: ${(e as Error)?.message ?? 'error'}`))
}
