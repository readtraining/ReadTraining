import { timingSafeEqual } from 'node:crypto'

import { TRPCError } from '@trpc/server'
import type Stripe from 'stripe'
import { z } from 'zod'

import { orderDelegates, sql } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import { allowed, LIMITS } from '../../lib/rateLimit.mjs'
import { learnerOnDate } from '../../lib/bookings.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { notifyAdmins } from '../../lib/notify.mjs'
import { requireStripe } from '../../lib/stripe.mjs'
import { siteUrl } from '../../lib/supabase.mjs'
import { ukToday } from '../provider/courses.mjs'
import { existingAccount } from './account.mjs'
import { courseSummary, deadlineText, sendLinkEmail, viewCode } from './emails.mjs'
import { handLearner, payCode } from './handOrder.mjs'
import { blockedReason, declinesSince, LINK_MAX_DECLINES, linkState, resendsOf, type LinkState } from './linkRules.mjs'

// A payment link after it is made (M5-38, docs/phase-8-build-detail.md):
//   - the pay page (/pay/<BK-ref>?k=<pay code>), public: who holds the code may see the booking, fill in its missing learners and pay
//     it by card in Stripe's own fields (never Klarna, never a wallet). The pay code is the SHA-256 of "pay:" and the payment's key, so
//     it is never the booking page's view code, and a wrong one is "not found", like a reference that doesn't exist;
//   - for whoever sent it (the provider's order roles for its own links; our team with the booking switch for any): the link to copy,
//     Resend (to the same email, or a corrected one) and Cancel.
// The booking itself is paid by Stripe's webhook (paid.mts markPaid), never here; a payment after the deadline follows the
// late-payment rule (M15).

type Writer = typeof Db | Parameters<Parameters<typeof Db.transaction>[0]>[0]

export const payLinkInput = z.object({
  ref: z.string().regex(/^BK-\d{4}-\d{6}$/),
  code: z.string().regex(/^[0-9a-f]{64}$/),
})

const NOT_FOUND = 'This payment link isn’t valid. Check you opened the whole link from your email, or ask for a new one.'
const refused = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message })

type LinkRow = { id: string; ref: string; status: string; amount_pence: number; hold: string | null; held: boolean; key: string; intent: string | null; buyer_email: string | null; staff: boolean; sender: string }
const LINK = sql`p.id, p.ref, p.status::text status, p.amount_pence, p.hold_expires_at hold, coalesce(p.hold_expires_at > now(), false) held, p.idempotency_key key,
  p.stripe_payment_intent_id intent, p.buyer_email,
  bool_or(o.channel = 'staff') staff, min(coalesce(o.seller_name, g.name)) sender`
const LINK_FROM = sql`public.payments p join public.orders o on o.payment_id = p.id and o.method = 'payment_link' join public.organisations g on g.id = o.provider_id`

/** The link this code opens, or "not found" (a wrong code, the view code, another booking's, or a booking that isn't a link). */
async function openLink(db: Writer, input: z.infer<typeof payLinkInput>): Promise<LinkRow> {
  const [p] = await db.execute<LinkRow>(sql`select ${LINK} from ${LINK_FROM} where p.ref = ${input.ref} group by p.id`)
  const ok = p?.key && timingSafeEqual(Buffer.from(payCode(p.key, p.buyer_email)), Buffer.from(input.code))
  if (!p || !ok) throw new TRPCError({ code: 'NOT_FOUND', message: NOT_FOUND })
  return { ...p, sender: p.staff ? 'ReadTraining' : p.sender }
}

/** What a link is now, with why it can't be paid when it can't (decision G). */
async function stateNow(db: Writer, p: LinkRow): Promise<{ state: LinkState; blocked: string | null }> {
  const blocked = p.status === 'pending' && p.held ? await blockedReason(db, p.id, ukToday()) : null
  const state = linkState(p, await declinesSince(db, p.ref), blocked)
  // ended by a date's cancel (M5-41): its own words
  if (state === 'cancelled') {
    const [byDate] = await db.execute(sql`select 1 from public.activity_log where action = 'checkout.link_ended_by_date' and target_id = ${p.ref} limit 1`)
    if (byDate) return { state: 'date_cancelled', blocked }
  }
  return { state, blocked }
}

// ---- the pay page -----------------------------------------------------------------------------------------------------------------
export type PayLinkView = {
  ref: string
  state: LinkState
  blocked: string | null // decision G: why it can't be paid
  deadline: string | null
  deadlineText: string | null
  totalPence: number
  sender: { name: string; readTraining: boolean }
  buyerName: string // for the card's billing name and the greeting (the email it went to already names them)
  view: string | null // the booking page's code, once it is paid
  lines: {
    title: string
    packageName: string | null
    includes: string[]
    method: string | null // classroom, live-online, self-paced
    startsOn: string | null
    endsOn: string | null
    sessions: { date: string; end?: string; from: string; to: string }[]
    venue: { name: string; street: string | null; city: string | null; postcode: string | null } | null
    quantity: number
    unitPence: number
    extrasPence: number
    totalPence: number
    provider: { name: string; slug: string | null }
    learners: string[] // names only
    needsLearners: boolean // left for the customer to fill in (H)
  }[]
}

/** The booking as its pay page shows it: never the learners' emails or phones, never anything of a card. */
export async function payLinkView(db: Writer, input: z.infer<typeof payLinkInput>): Promise<PayLinkView> {
  const p = await openLink(db, input)
  const { state, blocked } = await stateNow(db, p)
  const [buyer] = await db.execute<{ name: string }>(sql`select buyer_name name from public.orders where payment_id = ${p.id}::uuid order by created_at limit 1`)
  const rows = await db.execute<{ id: string; title: string; package_name: string | null; package_includes: { name: string }[] | null; method: string | null; starts_on: string | null; ends_on: string | null; sessions: PayLinkView['lines'][number]['sessions'] | null; venue_name: string | null; street: string | null; city: string | null; postcode: string | null; quantity: number; unit_pence: number; extras_pence: number; gross_pence: number; provider: string; slug: string | null }>(sql`
    select o.id, o.course_title title, o.package_name, o.package_includes, case when o.cohort_id is not null then k.method when o.self_paced then 'self-paced' end method,
           coalesce(k.starts_on, o.starts_on)::text starts_on, k.ends_on::text ends_on, k.sessions, v.name venue_name, v.street, v.city, v.postcode,
           o.quantity, o.unit_pence, o.extras_pence, o.gross_pence, coalesce(o.seller_name, g.name) provider, g.slug
    from public.orders o join public.organisations g on g.id = o.provider_id left join public.cohorts k on k.id = o.cohort_id left join public.venues v on v.id = k.venue_id
    where o.payment_id = ${p.id}::uuid order by o.created_at, o.id`)
  const names = rows.length
    ? await db.execute<{ order_id: string; name: string }>(sql`select order_id, first_name || ' ' || last_name name from public.order_delegates where order_id in (${sql.join(rows.map((r) => sql`${r.id}::uuid`), sql`, `)}) order by lower(first_name), lower(last_name)`)
    : []
  return {
    ref: p.ref,
    state,
    blocked,
    deadline: p.hold ? new Date(p.hold).toISOString() : null,
    deadlineText: p.hold ? deadlineText(p.hold) : null,
    totalPence: rows.reduce((n, r) => n + r.gross_pence, 0),
    sender: { name: p.sender, readTraining: p.staff },
    buyerName: buyer?.name ?? '',
    view: state === 'paid' ? viewCode(p.key) : null,
    lines: rows.map((r) => {
      const learners = names.filter((x) => x.order_id === r.id).map((x) => x.name)
      return {
        title: r.title,
        packageName: r.package_name,
        includes: (r.package_includes ?? []).map((x) => x.name),
        method: r.method,
        startsOn: r.starts_on,
        endsOn: r.ends_on,
        sessions: r.sessions ?? [],
        venue: r.venue_name ? { name: r.venue_name, street: r.street, city: r.city, postcode: r.postcode } : null,
        quantity: r.quantity,
        unitPence: r.unit_pence,
        extrasPence: r.extras_pence,
        totalPence: r.gross_pence,
        provider: { name: r.provider, slug: r.slug },
        learners,
        needsLearners: learners.length === 0,
      }
    }),
  }
}

const STATE_WORDS: Record<Exclude<LinkState, 'open' | 'blocked'>, (sender: string) => string> = {
  paid: () => 'This booking is already paid.',
  refunded: () => 'This booking couldn’t be made, so its payment was refunded.',
  ended: (sender) => `This link has ended. Call ${sender} for a new one.`,
  stopped: (sender) => `This link has stopped taking cards. Contact ${sender} for a new one.`,
  cancelled: (sender) => `This link was cancelled. Contact ${sender} if you still want a place.`,
  date_cancelled: (sender) => `The course date was cancelled, so this link has ended. Nothing was charged. Contact ${sender} if you’d like another date.`,
}

/** Our team is told once that a customer opened a link whose booking can no longer be made (decision G). */
async function tellBlocked(db: typeof Db, p: LinkRow, reason: string) {
  const action = 'email.admin_link_blocked_sent'
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${action}:${p.ref}`}))`)
    const [had] = await tx.execute(sql`select 1 from public.activity_log where action = ${action} and target_type = 'payment' and target_id = ${p.ref} limit 1`)
    if (had) return
    const [o] = await tx.execute<{ titles: string[]; provider: string }>(sql`select array_agg(o.course_title order by o.created_at) titles, min(coalesce(o.seller_name, g.name)) provider from public.orders o join public.organisations g on g.id = o.provider_id where o.payment_id = ${p.id}::uuid`)
    await notifyAdmins(db, 'orders.book', 'admin-link-blocked', { reference: p.ref, course: courseSummary(o?.titles ?? []), provider: o?.provider ?? '', reason, sender: p.sender }, { action, targetType: 'payment', targetId: p.ref }, null)
  }).catch((e) => console.error(`pay link ${p.ref}: could not tell our team: ${(e as Error)?.message ?? 'error'}`))
}

/** Refuses a link that can't be paid now, in the customer's words (and tells our team once for decision G). */
async function mustBeOpen(db: typeof Db, p: LinkRow) {
  const { state, blocked } = await stateNow(db, p)
  if (state === 'open') return
  if (state === 'blocked') {
    await tellBlocked(db, p, blocked!)
    throw refused(`${blocked} Nothing has been charged. Contact ${p.sender} about your booking.`)
  }
  throw refused(STATE_WORDS[state](p.sender))
}

export const payLinkLearnersInput = payLinkInput.extend({ learners: z.array(handLearner).min(1).max(5000) })

/**
 * The customer fills in the learners the person booking left for them (decision H), only on lines that have none; one per place, each
 * email once on its date, and nobody already on that date (read under the dates' locks, as the checkout reads it: the webhook pays a
 * held booking without checking again). `line` is the order's position on the pay page. Logged as the customer's.
 */
export async function saveLinkLearners(db: typeof Db, input: z.infer<typeof payLinkLearnersInput>): Promise<{ ok: true }> {
  const p = await openLink(db, input)
  await mustBeOpen(db, p)
  await db.transaction(async (tx) => {
    const [now] = await tx.execute<{ status: string; held: boolean }>(sql`select status::text status, coalesce(hold_expires_at > now(), false) held from public.payments where id = ${p.id}::uuid for update`)
    if (now?.status !== 'pending' || !now.held) throw refused(STATE_WORDS.ended(p.sender))
    const lines = await tx.execute<{ id: string; cohort_id: string | null; course_id: number; quantity: number; filled: number }>(sql`
      select o.id, o.cohort_id, o.course_id, o.quantity, (select count(*)::int from public.order_delegates d where d.order_id = o.id) filled
      from public.orders o where o.payment_id = ${p.id}::uuid order by o.created_at, o.id`)
    const dates = [...new Set(lines.flatMap((l) => (l.cohort_id ? [l.cohort_id] : [])))].sort()
    if (dates.length) await tx.execute(sql`select 1 from public.cohorts where id in (${sql.join(dates.map((id) => sql`${id}::uuid`), sql`, `)}) order by id for update`)
    if (input.learners.some((x) => !lines[x.line])) throw refused('A learner is for a course that isn’t in this booking.')
    const touched = [...new Set(input.learners.map((x) => x.line))]
    for (const i of touched) {
      const l = lines[i]
      const mine = input.learners.filter((x) => x.line === i)
      if (l.filled > 0) throw refused('The learners for this course are already filled in.')
      if (mine.length !== l.quantity) throw refused(`Enter one learner for each place: ${l.quantity} ${l.quantity === 1 ? 'place needs' : 'places need'} ${l.quantity} ${l.quantity === 1 ? 'learner' : 'learners'}.`)
    }
    const seen = new Map<string, Set<string>>()
    for (const x of input.learners) {
      const l = lines[x.line]
      const on = l.cohort_id ? `date:${l.cohort_id}` : `course:${l.course_id}`
      const emails = seen.get(on) ?? new Set<string>()
      if (emails.has(x.email)) throw refused('Each place on a date needs a different person: two learners have the same email.')
      seen.set(on, emails.add(x.email))
    }
    const onDates = input.learners.flatMap((x) => (lines[x.line].cohort_id ? [{ cohort: lines[x.line].cohort_id!, email: x.email, name: `${x.firstName} ${x.lastName}` }] : []))
    const taken = await learnerOnDate(tx, onDates)
    if (taken) throw refused(`${onDates.find((x) => x.email === taken.email)?.name ?? taken.email} can’t be booked on this date: they already have a place on it. Check their email address, or contact ${p.sender}.`)
    await tx.insert(orderDelegates).values(input.learners.map((x) => ({ orderId: lines[x.line].id, firstName: x.firstName, lastName: x.lastName, email: x.email, phone: x.phone, firstAid: null })))
    await logActivity(tx, { actorUserId: null, actorIdentity: 'system', action: 'checkout.link_learners', targetType: 'payment', targetId: p.ref, metadata: { learners: input.learners.length }, ip: null })
  })
  return { ok: true }
}

/**
 * Pay pressed on the pay page: Stripe's payment for the booking, by card only (Apple Pay and Google Pay ride on it), for the order's
 * total. One open Stripe payment is reused (Pay twice, a refused card tried again); after a Resend cancelled the last one, the next
 * Pay makes a new one with its own key (`checkout-<payment>-<resends>`: Stripe would replay a cancelled one for 24 hours under the
 * same key), and the payment's Stripe id moves to it, each one logged (checkout.link_intent). Stripe out of reach: try again.
 */
export async function payLinkStart(db: typeof Db, input: z.infer<typeof payLinkInput>): Promise<{ clientSecret: string | null; amountPence: number; paid: boolean }> {
  const p = await openLink(db, input)
  if (p.status === 'paid') return { clientSecret: null, amountPence: p.amount_pence, paid: true }
  await mustBeOpen(db, p)
  const [empty] = await db.execute(sql`select 1 from public.orders o where o.payment_id = ${p.id}::uuid and not exists (select 1 from public.order_delegates d where d.order_id = o.id) limit 1`)
  if (empty) throw refused('Fill in the learners for each course first.')
  const s = requireStripe()
  try {
    let intent: Stripe.PaymentIntent | null = p.intent ? await s.paymentIntents.retrieve(p.intent) : null
    if (intent && ['succeeded', 'processing', 'requires_capture'].includes(intent.status)) return { clientSecret: null, amountPence: p.amount_pence, paid: true }
    if (!intent || intent.status === 'canceled') {
      const round = await resendsOf(db, p.ref)
      // a Stripe payment cancelled while the link is still live (a date's cancel that was then refused, Stripe's dashboard, …: QA
      // M541-1) gets a fresh payment, never Stripe's replay of the cancelled one under the same key: the key carries the cancelled one.
      // (A link stopped after five refused cards never gets here: mustBeOpen refuses it until it is resent.)
      const made = await s.paymentIntents.create(
        { amount: p.amount_pence, currency: 'gbp', allowed_payment_method_types: ['card'], description: `ReadTraining booking ${p.ref}`, metadata: { payment_id: p.id, ref: p.ref } },
        { idempotencyKey: intent?.status === 'canceled' ? `checkout-${p.id}-${round}-after-${intent.id}` : `checkout-${p.id}-${round}` },
      )
      // moved from the cancelled one (or set the first time); another Pay at the same moment that moved it first wins, and its intent is used
      const moved = await db.execute(sql`update public.payments set stripe_payment_intent_id = ${made.id}, livemode = ${made.livemode}, updated_at = now()
        where id = ${p.id}::uuid and status = 'pending' and stripe_payment_intent_id is not distinct from ${p.intent} returning id`)
      if (moved.length) {
        await logActivity(db, { actorUserId: null, actorIdentity: 'system', action: 'checkout.link_intent', targetType: 'payment', targetId: p.ref, metadata: { intent: made.id, round }, ip: null })
        intent = made
      } else {
        const [now] = await db.execute<{ intent: string | null; status: string }>(sql`select stripe_payment_intent_id intent, status::text status from public.payments where id = ${p.id}::uuid`)
        // the link was cancelled (or ended, or paid another way) while this Pay was making its payment (stream 2 review #8): the new
        // payment is cancelled at Stripe and the Pay refused, so no card form opens for a link that no longer takes payments
        if (now?.status !== 'pending') {
          await s.paymentIntents.cancel(made.id).catch(() => {})
          if (now?.status === 'paid') return { clientSecret: null, amountPence: p.amount_pence, paid: true }
          throw refused(STATE_WORDS.ended(p.sender))
        }
        if (now?.intent && now.intent !== made.id) {
          await s.paymentIntents.cancel(made.id).catch(() => {})
          intent = await s.paymentIntents.retrieve(now.intent)
        } else intent = made
      }
    }
    if (!intent?.client_secret) throw new Error('no client secret')
    return { clientSecret: intent.client_secret, amountPence: p.amount_pence, paid: false }
  } catch (e) {
    if (e instanceof TRPCError) throw e
    console.error(`pay link ${p.ref}: Stripe: ${(e as Stripe.errors.StripeError)?.type ?? (e as Error)?.message ?? 'error'}`)
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: `We couldn’t reach the card payment service. Your places are still held until ${deadlineText(p.hold!)}: please try again.` })
  }
}

// ---- for whoever sent it --------------------------------------------------------------------------------------------------------
export const linkRefInput = z.object({ ref: z.string().regex(/^BK-\d{4}-\d{6}$/) })
export type LinkSender = { userId: string; channel: 'provider' | 'staff'; organisationId: string | null; ip: string | null }

/** A link this sender may act on: a provider only its own links (never our team's on its dates); our team any. */
async function senderLink(db: Writer, ref: string, by: LinkSender): Promise<LinkRow> {
  const [p] = await db.execute<LinkRow & { providers: string[]; channels: string[] }>(sql`
    select ${LINK}, array_agg(distinct o.provider_id::text) providers, array_agg(distinct o.channel) channels from ${LINK_FROM} where p.ref = ${ref} group by p.id`)
  const mine = p && (by.channel === 'staff' || (p.channels.every((c) => c === 'provider') && p.providers.every((x) => x === by.organisationId)))
  if (!p || !mine) throw new TRPCError({ code: 'NOT_FOUND', message: 'This payment link wasn’t found.' })
  return { ...p, sender: p.staff ? 'ReadTraining' : p.sender }
}

/** The link to copy (only while it can still be paid), its deadline and its state. */
export async function linkOf(db: Writer, ref: string, by: LinkSender) {
  const p = await senderLink(db, ref, by)
  const { state, blocked } = await stateNow(db, p)
  return { state, blocked, deadline: p.hold ? new Date(p.hold).toISOString() : null, url: state === 'open' || state === 'stopped' ? `${siteUrl}/pay/${encodeURIComponent(p.ref)}?k=${payCode(p.key, p.buyer_email)}` : null, email: p.buyer_email }
}

// a link's Stripe payment already paid (or being paid) is refused, never changed under the customer; otherwise Stripe's payment, if any
async function refusePaidAtStripe(p: LinkRow) {
  if (!p.intent) return null
  const intent = await requireStripe().paymentIntents.retrieve(p.intent)
  if (['succeeded', 'processing', 'requires_capture'].includes(intent.status)) throw refused('This booking has just been paid, so its link can’t be changed. Refresh the page.')
  return intent
}
// cancels Stripe's open payment for a link first: one already paid (or being paid) is refused, never cancelled under the customer
async function stopStripe(p: LinkRow, key: string) {
  const intent = await refusePaidAtStripe(p)
  if (intent && intent.status !== 'canceled') await requireStripe().paymentIntents.cancel(intent.id, { cancellation_reason: 'requested_by_customer' }, { idempotencyKey: key })
}

// a link's dates, locked in id order (as saveLinkLearners and the checkout take them)
async function lockLinkDates(tx: Pick<typeof Db, 'execute'>, paymentId: string) {
  await tx.execute(sql`select 1 from public.cohorts where id in (select cohort_id from public.orders where payment_id = ${paymentId}::uuid and cohort_id is not null) order by id for update`)
}

// Moving the learners who have the old buyer email to the corrected one must not put one person twice on a date (or twice on one
// self-paced course in this booking): refused in words, so the sender changes the learners first (the user, 22 Dec)
async function refuseLearnerTwice(db: Pick<typeof Db, 'execute'>, paymentId: string, oldEmail: string | null, newEmail: string) {
  if (!oldEmail) return
  const moving = await db.execute<{ order_id: string; cohort_id: string | null; course_id: number }>(sql`
    select d.order_id, o.cohort_id, o.course_id from public.order_delegates d join public.orders o on o.id = d.order_id
    where o.payment_id = ${paymentId}::uuid and lower(d.email) = lower(${oldEmail})`)
  if (!moving.length) return
  const dates = [...new Set(moving.flatMap((m) => (m.cohort_id ? [m.cohort_id] : [])))]
  const onDate = await learnerOnDate(db as never, dates.map((cohort) => ({ cohort, email: newEmail })))
  const [inBooking] = await db.execute(sql`
    select 1 from public.order_delegates d join public.orders o on o.id = d.order_id
    where o.payment_id = ${paymentId}::uuid and lower(d.email) = ${newEmail} and o.cohort_id is null
      and o.course_id in (${sql.join(moving.map((m) => sql`${m.course_id}`), sql`, `)}) limit 1`)
  if (onDate || inBooking) throw refused(`${newEmail} is already a learner on ${onDate ? 'this date' : 'this course in the booking'}, so the booking can’t move to that email. Change the learners first, then resend.`)
}

export const resendInput = linkRefInput.extend({ email: z.string().trim().toLowerCase().max(254).email('Enter an email address in the correct format, like name@example.com.').optional() })

/**
 * Resend (decision 3): the link again to the customer, or to a corrected email (the booking then belongs to that email's account, if it
 * has one, never the mistyped one's). Stripe's open payment is cancelled first, so the next Pay starts a fresh one and the count of
 * refused cards starts again. Only while the link is live (blocked or not: the sender may resend once the date is sorted out).
 */
// `emailed`: whether the link's email went (system review L2, 30 Dec): the link is renewed either way, and the page says when it didn't
export async function resendLink(db: typeof Db, input: z.infer<typeof resendInput>, by: LinkSender): Promise<{ ok: true; email: string; emailed: boolean }> {
  const p = await senderLink(db, input.ref, by)
  if (p.status !== 'pending' || !p.held) throw refused(p.status === 'paid' ? 'This booking is already paid.' : 'This link has ended. Take the order again to send a new one.')
  const round = await resendsOf(db, p.ref)
  const email = input.email ?? p.buyer_email ?? ''
  const changed = Boolean(input.email && input.email !== (p.buyer_email ?? '').toLowerCase())
  const owner = changed ? await existingAccount(db, input.email!) : undefined
  // checked before Stripe's payment is cancelled (nothing undone for a refusal), and again under the locks below
  if (changed) await refuseLearnerTwice(db, p.id, p.buyer_email, input.email!)
  try {
    // at most 5 resends a day per booking (outside review #4), counted only for one that goes ahead: not for a link just paid at Stripe
    // nor a learner twice (pre-push review #5), and before Stripe's payment is cancelled, so a refused one changes nothing
    await refusePaidAtStripe(p)
    if (!(await allowed('linkResend', p.ref))) throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: LIMITS.linkResend.message })
    await stopStripe(p, `link-resend-${p.id}-${round}`)
  } catch (e) {
    if (e instanceof TRPCError) throw e
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'We couldn’t reach the card payment service to resend the link. Try again in a moment.' })
  }
  await db.transaction(async (tx) => {
    // lock order: the link's dates, then its payment, as a date's cancel takes them (date → payment, endLinkForDate; review of M5-41
    // #4a), so a corrected-email resend and a cancel at the same moment can't lock them crosswise. The dates are locked even with no
    // change of email (the cost is small), so the order is always the same
    await lockLinkDates(tx, p.id)
    const [now] = await tx.execute<{ status: string; held: boolean }>(sql`select status::text status, coalesce(hold_expires_at > now(), false) held from public.payments where id = ${p.id}::uuid for update`)
    if (now?.status !== 'pending' || !now.held) throw refused('This link has just ended or been paid. Refresh the page.')
    if (changed) {
      // read under the dates' locks, as the pay page's learners step takes them, so a learner added there at this moment is counted
      await refuseLearnerTwice(tx, p.id, p.buyer_email, input.email!)
      await tx.execute(sql`update public.payments set buyer_email = ${email}, buyer_user_id = ${owner ?? null}, updated_at = now() where id = ${p.id}::uuid`)
      await tx.execute(sql`update public.orders set buyer_email = ${email}, buyer_user_id = ${owner ?? null}, updated_at = now() where payment_id = ${p.id}::uuid`)
      // a learner with the mistyped buyer email (the buyer booked a place for themselves) follows the correction, so their joining
      // instructions and their account's view of the booking go to the right address (stream 2 review #9)
      if (p.buyer_email) await tx.execute(sql`update public.order_delegates set email = ${email}
        where order_id in (select id from public.orders where payment_id = ${p.id}::uuid) and lower(email) = lower(${p.buyer_email})`)
    }
    await logActivity(tx, { actorUserId: by.userId, actorIdentity: by.channel === 'provider' ? 'provider' : 'admin', organisationId: by.organisationId, action: 'checkout.link_resent', targetType: 'payment', targetId: p.ref, metadata: { round: round + 1, ...(owner !== undefined ? { emailChanged: true } : {}) }, ip: by.ip })
  })
  const emailed = await sendLinkEmail(db, p.id, 'payment-link', round + 1)
  return { ok: true, email, emailed }
}

/**
 * Cancel a link's booking (its sender's own step, never the checkout's give-up, which is the customer's): Stripe asked first (paid or
 * being paid: refused) and its payment cancelled, then the booking ended under its lock, its places free at once. Logged as the sender.
 */
export async function cancelLink(db: typeof Db, input: z.infer<typeof linkRefInput>, by: LinkSender): Promise<{ ok: true }> {
  const p = await senderLink(db, input.ref, by)
  if (p.status !== 'pending') throw refused(p.status === 'paid' ? 'This booking is already paid: cancel it as a booking instead.' : 'This link has already ended.')
  try {
    await stopStripe(p, `link-cancel-${p.id}`)
  } catch (e) {
    if (e instanceof TRPCError) throw e
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'We couldn’t reach the card payment service to cancel the link. Try again in a moment.' })
  }
  await db.transaction(async (tx) => {
    const [now] = await tx.execute<{ status: string }>(sql`select status::text status from public.payments where id = ${p.id}::uuid for update`)
    // Stripe's own "cancelled" message may have ended it a moment ago (paid.mts paymentCanceled): ended either way
    if (now?.status === 'pending') {
      await tx.execute(sql`update public.payments set status = 'cancelled', hold_expires_at = null, updated_at = now() where id = ${p.id}::uuid`)
      await tx.execute(sql`update public.orders set status = 'failed', updated_at = now() where payment_id = ${p.id}::uuid and status = 'pending'`)
    } else if (now?.status === 'paid') throw refused('This booking has just been paid. Refresh the page.')
    await logActivity(tx, { actorUserId: by.userId, actorIdentity: by.channel === 'provider' ? 'provider' : 'admin', organisationId: by.organisationId, action: by.channel === 'provider' ? 'provider.order_cancelled' : 'admin.order_link_cancelled', targetType: 'payment', targetId: p.ref, metadata: {}, ip: by.ip })
  })
  // the customer is told the link was cancelled and nothing was charged (decision B, the user 23 Dec), once, after the commit
  const { afterPayment } = await import('./after.mjs')
  await afterPayment(db, p.id)
  return { ok: true }
}


// ---- a date the provider cancels (M5-41, plan §3.2) -------------------------------------------------------------------------------
// Its payment links waiting to be paid (each on that date only: one covering other dates refuses the cancel) are ended by the system,
// not by their sender's Cancel (whose senderLink refuses a provider ending our team's link). Stripe is asked first, outside any
// transaction (paid or being paid: the cancel is refused, never a payment cancelled under the customer); then, under the date's lock,
// each is ended and its places freed.
export type DateLink = { id: string; ref: string; intent: string | null }
export const linksOnDate = (db: Writer, cohortId: string) => db.execute<DateLink>(sql`
  select distinct p.id, p.ref, p.stripe_payment_intent_id intent from public.payments p join public.orders o on o.payment_id = p.id
  where o.cohort_id = ${cohortId}::uuid and o.method = 'payment_link' and o.status = 'pending' and p.status = 'pending' and p.hold_expires_at > now()`)

export async function stopLinkForDate(l: DateLink): Promise<void> {
  if (!l.intent) return
  try {
    const s = requireStripe()
    const intent = await s.paymentIntents.retrieve(l.intent)
    if (['succeeded', 'processing', 'requires_capture'].includes(intent.status)) throw new TRPCError({ code: 'CONFLICT', message: 'A customer is paying a link for these dates right now. Try again in a few minutes.' })
    if (intent.status !== 'canceled') await s.paymentIntents.cancel(l.intent, { cancellation_reason: 'requested_by_customer' }, { idempotencyKey: `date-cancel-${l.intent}` })
  } catch (e) {
    if (e instanceof TRPCError) throw e
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'We couldn’t reach the card payment service to end the payment links on these dates. Try again in a moment.' })
  }
}

/** Inside the date's lock: the link's booking ended (its places free at once), logged as the system. */
export async function endLinkForDate(tx: Writer, l: DateLink, cohortId: string): Promise<void> {
  const [now] = await tx.execute<{ status: string }>(sql`select status::text status from public.payments where id = ${l.id}::uuid for update`)
  if (now?.status === 'paid') throw new TRPCError({ code: 'CONFLICT', message: 'A booking on these dates has just been paid. Try again.' })
  if (now?.status !== 'pending') return
  await tx.execute(sql`update public.payments set status = 'cancelled', hold_expires_at = null, updated_at = now() where id = ${l.id}::uuid`)
  await tx.execute(sql`update public.orders set status = 'failed', updated_at = now() where payment_id = ${l.id}::uuid and status = 'pending'`)
  await logActivity(tx, { actorUserId: null, actorIdentity: 'system', action: 'checkout.link_ended_by_date', targetType: 'payment', targetId: l.ref, metadata: { cohort: cohortId }, ip: null })
}

// ---- the reminder the morning before a link ends (M5-38; decision A, the user 23 Dec) ------------------------------------------------
// A step of the daily job (modules/jobs/daily.mts, early each morning): every link ending within the next 24 hours gets its reminder,
// once for each link sent. Never for a 30-minute link (it is paid during the call) or one that has stopped taking cards.
export const REMIND_HOURS = 24
export const linksToRemind = (conn: Writer, limit = 200) => conn.execute<{ id: string; ref: string; hold: string }>(sql`
  select p.id, p.ref, p.hold_expires_at hold from public.payments p
  where p.status = 'pending' and p.hold_expires_at > now() and p.hold_expires_at <= now() + make_interval(hours => ${REMIND_HOURS})
    and p.hold_expires_at - p.created_at > interval '1 hour'
    and exists (select 1 from public.orders o where o.payment_id = p.id and o.method = 'payment_link')
  order by p.hold_expires_at limit ${limit}`)

/** Sends each link ending soon its reminder (each once per link sent). Returns how many were looked at and sent. */
export async function remindLinks(conn: typeof Db): Promise<{ checked: number; sent: number }> {
  let sent = 0
  const due = await linksToRemind(conn)
  for (const p of due) {
    if ((await declinesSince(conn, p.ref)) >= LINK_MAX_DECLINES) continue
    if (await sendLinkEmail(conn, p.id, 'payment-link-reminder', await resendsOf(conn, p.ref))) sent++
  }
  return { checked: due.length, sent }
}
