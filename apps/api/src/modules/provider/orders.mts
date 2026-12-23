import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { sql } from '@readtraining/db'
import { can } from '@readtraining/permissions'

import { splitOf } from '../../lib/money.mjs'
import { refundIsOpen, disputeOpenOn } from '../../lib/refundOpen.mjs'
import { createTRPCRouter, orgProcedure, refuse } from '../../trpc/trpc.mjs'
import { extrasOf } from '../../lib/extras.mjs'
import { bankReasonWords } from '../../lib/disputeMoney.mjs'
import { bankHolidays, subtractWorkingDays } from '../../lib/workingDays.mjs'
import { DISPUTE_FACTS, DISPUTE_FROM, moneyOfRow } from '../admin/disputeEmails.mjs'
import { checkDayRange, givenBackLine } from '../../lib/providerMoney.mjs'
import { newOrderProcedures } from './newOrder.mjs'
import { replacedByDateCancel } from '../../lib/cancelledDate.mjs'

// A provider's real orders and learners (M4-35, plan A9): what learners booked with it online (the checkout, M4-26) and what our
// team booked for it (staff bookings). Read only: every figure is what was saved on the order; refunds, cancellations and lost
// disputes come from the ledger, which our team writes (plan M13). A provider sees only its own orders.
// - Pending (still being paid) and failed checkouts are never shown: nothing was booked (plan A9).
// - Orders: the roles that view orders. The money the provider earns (the card fee and commission off the full price, less what
//   was given back) only to the roles that view finance; a discount Read Training gave is Read Training's (plan D4), so it never
//   lowers the provider's earning. Never anything of the card (A9): we hold none.
// - Learners: the roles that view learners; a tutor only the learners on the dates they teach, and no orders.
// - ReadTraining staff working in a provider's pages never read these (lib/actor.mts STAFF_VIEWS has neither).

const SHOWN = sql.raw(`('paid', 'part_refunded', 'refunded', 'cancelled')`)
const STATUS = ['paid', 'part_refunded', 'refunded', 'cancelled'] as const
// the orders a provider's order pages list (never its learners or places): every booked one, and an order taken by hand with a payment
// link while its link is live ("Waiting for payment", M5-38), judged by its hold, never its status alone. One that ended unpaid goes.
const LISTED = sql`(o.status in ${SHOWN} or (o.status = 'pending' and o.method = 'payment_link'
  and exists (select 1 from public.payments wp where wp.id = o.payment_id and wp.hold_expires_at > now())))`
const METHODS = ['card', 'bnpl', 'wallet', 'free', 'invoice', 'payment_link'] as const
// a UK day (both ends of a range included, worked out in Europe/London, so right across the clock change: the activity log's rule)
// a day that exists (2026-02-30 or 2026-13-45 fit the pattern but are no day: they are ignored like any odd value, QA F-1)
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const t = Date.parse(`${v}T00:00:00Z`)
    return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v
  })
const PER_PAGE = 10
// a team member as the provider's pages name them: their profile name, or their email when the profile has none (a member who joined
// with an account that already had a password is never asked for one), as the Team page lists them. Null only when the login is gone.
const memberName = (id: ReturnType<typeof sql.raw>) => sql`coalesce(
  (select nullif(trim(concat_ws(' ', bp.first_name, bp.last_name)), '') from public.profiles bp where bp.id = ${id}),
  (select bu.email from auth.users bu where bu.id = ${id}))`

const listInput = z.object({
  q: z.string().trim().max(80).optional(),
  // a course number the database can hold (its integer); anything else means no course filter, never a failed list (QA L-1)
  courseId: z.number().int().positive().max(2_147_483_647).optional().catch(undefined),
  cohortId: z.string().uuid().optional(),
  page: z.number().int().min(1).max(10000).default(1),
})
// every word typed must be found in one of the fields (an ILIKE pattern, its wildcards taken literally)
const like = (w: string) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
const words = (q?: string) => (q ? q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6) : [])

// a learner seen by role: every learner, or (a tutor) the ones on their own dates
async function learnerScope(ctx: Parameters<typeof refuse>[0] & { actor: Parameters<typeof can>[0] }, organisationId: string, path: string) {
  if (can(ctx.actor, 'provider.learners.view', { organisationId })) return sql`true`
  if (can(ctx.actor, 'provider.learners.view', { organisationId, tutorUserId: ctx.user.id })) return sql`k.tutor_user_id = ${ctx.user.id}::uuid`
  return refuse(ctx, 'provider.learners.view', organisationId, path, true)
}

// The provider's booked places, one row per learner on an order: each learner named at checkout, or (an old or staff booking for
// one place with no names) its buyer, as Skill Saver counts who attended (lib/skillSaver.mts). `key` identifies the row: a learner's
// page address uses it, never their email.
// a learner's answer to the SIA first aid question (order_delegates.first_aid): 'have', 'need', or null when it wasn't asked (not an
// SIA classroom course, a package with first aid, a buyer with no learner row, or a booking from before the question)
type FirstAid = 'have' | 'need' | null
// `first_aid_ref`: the first aid they bought with the booking and not refunded (order_extras), for the "First aid booked" pill (QA FA14-4)
const places = (organisationId: string) => sql`
  places as (
    select d.id key, lower(d.email) email, d.first_name, d.last_name, d.phone, o.id order_id, d.first_aid,
      (select x.ref from public.order_extras x where x.delegate_id = d.id and x.refunded_at is null limit 1) first_aid_ref
    from public.order_delegates d join public.orders o on o.id = d.order_id
    where o.provider_id = ${organisationId}::uuid and o.status in ${SHOWN}
    union all
    select o.id, lower(o.buyer_email), split_part(btrim(o.buyer_name), ' ', 1),
      nullif(btrim(substr(btrim(o.buyer_name), length(split_part(btrim(o.buyer_name), ' ', 1)) + 1)), ''), o.buyer_phone, o.id, null::text, null::text
    from public.orders o
    where o.provider_id = ${organisationId}::uuid and o.status in ${SHOWN} and o.quantity = 1
      and not exists (select 1 from public.order_delegates d where d.order_id = o.id)
  )`

type OrderRow = {
  id: string
  ref: string
  at: string
  status: (typeof STATUS)[number] | 'pending'
  hold: string | null
  channel: 'online' | 'staff' | 'provider'
  method: string
  buyer_name: string
  buyer_email: string
  buyer_company: string | null
  course_id: number
  course_title: string
  cohort_id: string | null
  starts_on: string | null
  quantity: number
  gross_pence: number
  open_refund: 'learner' | 'ours' | null
  failed_refund: boolean
  open_dispute: boolean
  paid_nothing: boolean
  booked_by_name: string | null
}
const ORDER = sql`
  o.id, o.ref, coalesce(p.paid_at, o.created_at) at, o.status::text status, case when o.status = 'pending' then p.hold_expires_at end hold, o.channel, o.method::text method,
  o.buyer_name, o.buyer_email, o.buyer_company, o.course_id, o.course_title, o.cohort_id, coalesce(k.starts_on, o.starts_on)::text starts_on,
  o.quantity, o.gross_pence,
  -- an open refund (the shared open rule): the customer's own request ('learner'), or one our team or the system started ('ours'),
  -- which is never the provider's to answer (OR-15, P3F-3)
  (select case when bool_or(r.asked_by = 'learner') then 'learner' when count(*) > 0 then 'ours' end from public.refunds r where r.order_id = o.id and ${refundIsOpen('r')}) open_refund,
  -- a refund Stripe couldn't make, still being sorted out by our team (OR-9): "Refund in progress", never Refunded
  exists (select 1 from public.refunds fr where fr.order_id = o.id and fr.status = 'failed') failed_refund,
  ${disputeOpenOn('o.id')} open_dispute,
  -- the customer paid nothing (a free place, or all of it a discount we paid): on a cancelled date they choose another date only
  (o.gross_pence - o.discount_pence) <= 0 paid_nothing,
  -- who booked it, only for the provider's own bookings (M5-47 channel 'provider'): its member's name. Never our staff's name or id on
  -- our team's bookings: the provider sees "Read Training" (the user, P2-Q1)
  case when o.channel = 'provider' then ${memberName(sql.raw('o.booked_by'))} end booked_by_name`
const ORDER_FROM = sql`public.orders o left join public.payments p on p.id = o.payment_id left join public.cohorts k on k.id = o.cohort_id`
const orderOf = (r: OrderRow) => ({
  ref: r.ref,
  at: new Date(r.at).toISOString(),
  status: r.status,
  // a payment link still waiting (M5-38): when it ends; its booking isn't made until it is paid
  waitingUntil: r.status === 'pending' && r.hold ? new Date(r.hold).toISOString() : null,
  // who booked it (orders.channel, M5-47): online, on the website; staff, our team for the customer; provider, the provider's own
  channel: r.channel,
  // the provider's own booking: the member who booked it, by name or email (null: their account was closed, "A former team member")
  bookedByName: r.channel === 'provider' ? r.booked_by_name : null,
  method: r.method,
  customer: { name: r.buyer_name, email: r.buyer_email, company: r.buyer_company },
  course: { id: r.course_id, title: r.course_title },
  cohortId: r.cohort_id,
  startsOn: r.starts_on,
  quantity: r.quantity,
  pricePence: r.gross_pence,
  // 'learner': the customer asked for a refund (the provider answers it); 'ours': ReadTraining is refunding it; null: none open
  openRefund: r.open_refund,
  failedRefund: r.failed_refund,
  openDispute: r.open_dispute,
  paidNothing: r.paid_nothing,
})

type Session = { date: string; end: string; from: string; to: string }

// An order's refunds, cancellations and disputes for its provider (M5-09), each event once (architecture review H2): refund requests
// from refunds (kind refund, a first aid refund with its reference), cancellations from the ledger's cancel lines (a cancel's refund
// row, M5-15, only joined to it), disputes from disputes; never the ledger's refund or dispute lines as well.
// What the provider may read (H1): the learner's own reason and the provider's own reply, Stripe's or a hand dispute's reason. Our
// team's own text never leaves the server: the reason on a refund our team asked for, our decision notes, a cancellation's note. Our
// team's refund shows only once it moved money ("ReadTraining refunded this booking"); one still waiting or declined is our own
// process. Amounts only for the roles that view finance. A refund approved before Milestone 5 (back_via null, settled by hand: R1)
// reads as recorded, never as being refunded.
type HistoryEvent =
  | { kind: 'refund'; at: string; by: 'learner' | 'staff' | 'system'; state: string; backVia: 'stripe' | 'bank' | 'none' | null; reason: string | null; providerReply: string | null; ourNote: string | null; providerDecidedAt: string | null; decidedAt: string | null; refundedAt: string | null; firstAidRef: string | null; askedPence: number | null; amountPence: number | null }
  | { kind: 'cancel'; at: string; amountPence: number | null }
  | { kind: 'dispute'; at: string; state: string; stripeStatus: string | null; reason: string | null; evidenceDue: string | null; closedAt: string | null; amountPence: number | null; money: string }
// `o`: the order's id, reference and status. A booking our team cancelled that held no money (a free place) has no ledger cancel line:
// its cancellation comes from our own log line (admin.order_cancelled), so the history still says it was cancelled (M5-09).
async function historyOf(db: Parameters<typeof extrasOf>[0], o: { id: string; ref: string; status: string }, finance: boolean): Promise<HistoryEvent[]> {
  const orderId = o.id
  const iso = (v: string | null) => (v ? new Date(v).toISOString() : null)
  const money = (n: number) => (finance ? n : null)
  const [refundRows, cancelRows, disputeRows, holidays] = await Promise.all([
    db.execute<{ created_at: string; asked_by: 'learner' | 'staff' | 'system'; status: string; back_via: string | null; reason: string; provider_reply: string | null; decision_note: string | null; provider_decided_at: string | null; decided_at: string | null; refunded_at: string | null; first_aid_ref: string | null; asked_pence: number; amount_pence: number; replaced: boolean }>(sql`
      select r.created_at, r.asked_by, r.status::text status, r.back_via, r.reason, r.provider_reply, r.decision_note, r.provider_decided_at, r.decided_at, r.refunded_at,
        ${replacedByDateCancel('r.id')} replaced,
        (select x.ref from public.order_extras x where x.id = r.extra_id) first_aid_ref, r.asked_pence, r.amount_pence
      from public.refunds r where r.order_id = ${orderId}::uuid and r.kind = 'refund'
        and (r.asked_by <> 'staff' or r.status::text in ('approved', 'refunded', 'failed'))`),
    db.execute<{ at: string; given: number }>(sql`
      select l.at, -(l.gross_pence - l.discount_pence)::int given from public.ledger_entries l where l.order_id = ${orderId}::uuid and l.type = 'cancel'`),
    // a dispute lost gives back what was left on the order, which can be less than the bank disputed: its ledger line's amount (gross
    // less the discount undone, as the cancel line's), never disputes.amount_pence
    // with the facts the dispute emails and the Disputes list read (disputeEmails.mts DISPUTE_FACTS), so its money words are the same
    db.execute<Parameters<typeof moneyOfRow>[0] & { created_at: string; stripe_status: string | null; stripe_reason: string | null; evidence_due: string; closed_at: string | null; given: number }>(sql`
      select ${DISPUTE_FACTS}, d.created_at, d.stripe_status, d.closed_at,
        (select -coalesce(sum(l.gross_pence - l.discount_pence), 0) from public.ledger_entries l where l.dispute_id = d.id and l.type = 'dispute')::int given
      from ${DISPUTE_FROM} where d.order_id = ${orderId}::uuid`),
    bankHolidays(),
  ])
  // a cancelled booking with no ledger cancel line (nothing was held: a free place): the day our team cancelled it, from our log
  const [freeCancel] = o.status === 'cancelled' && !cancelRows.length
    ? await db.execute<{ at: string }>(sql`
        select l.at from public.activity_log l where l.action = 'admin.order_cancelled' and l.target_type = 'order' and l.target_id = ${o.ref} order by l.at desc limit 1`)
    : []
  const events: HistoryEvent[] = [
    ...refundRows.map((r) => ({
      kind: 'refund' as const,
      at: iso(r.asked_by === 'staff' ? (r.decided_at ?? r.created_at) : r.created_at)!,
      by: r.asked_by,
      // replaced by the offer when its date was cancelled (outside review #4, #6)
      state: r.status === 'approved' && !r.back_via ? 'recorded' : r.status === 'withdrawn' && r.replaced ? 'replaced' : r.status,
      // how the money goes back, saved when it was approved: to the card (Stripe), by bank transfer, or to the wallet
      backVia: (r.back_via as 'stripe' | 'bank' | 'none' | null) ?? null,
      // the learner's own words; never our team's
      reason: r.asked_by === 'learner' ? r.reason : null,
      providerReply: r.provider_reply,
      // our team's reason on a learner's request: the provider reads it (H1); on our own refunds it stays ours
      ourNote: r.asked_by === 'learner' && !r.replaced ? r.decision_note : null,
      providerDecidedAt: iso(r.provider_decided_at),
      decidedAt: iso(r.decided_at),
      refundedAt: iso(r.refunded_at),
      firstAidRef: r.first_aid_ref,
      askedPence: money(r.asked_pence),
      amountPence: money(r.amount_pence),
    })),
    ...cancelRows.map((c) => ({ kind: 'cancel' as const, at: iso(c.at)!, amountPence: money(c.given) })),
    ...(freeCancel ? [{ kind: 'cancel' as const, at: iso(freeCancel.at)!, amountPence: money(0) }] : []),
    // the bank's reason in words (never our team's own note on a dispute it recorded by hand), our evidence date (the bank's less 2
    // working days, as the email says), and what it means for the earning: disputeMoneyOf, with the provider's share for the finance roles
    ...disputeRows.map((d) => {
      const m = moneyOfRow(d)
      return {
        kind: 'dispute' as const, at: iso(d.created_at)!, state: d.status, stripeStatus: d.stripe_status, reason: bankReasonWords(d.stripe_reason),
        evidenceDue: d.status === 'open' && d.amount_pence > 0 ? subtractWorkingDays(d.evidence_due, 2, holidays.days) : null, closedAt: iso(d.closed_at),
        amountPence: money(d.status === 'lost' ? d.given : d.amount_pence), money: finance ? m.listWords : m.words,
      }
    }),
  ]
  return events.sort((a, b) => b.at.localeCompare(a.at))
}

export const providerOrdersRouter = createTRPCRouter({
  // an order taken by phone (M5-36 to M5-39): the New order form's courses, its price, placing it, and a payment link's steps
  ...newOrderProcedures,

  // Orders: the provider's own, newest first, 10 a page; found by order number, the customer's booking reference (BK-…, the one
  // on their confirmation and in the provider's new-booking email: QA 35-1), customer name or email; by status and channel;
  // for one course (the course overview's Orders tab) or one date
  list: orgProcedure('provider.orders.view')
    .input(
      listInput.extend({
        status: z.enum(STATUS).optional(),
        // the filters (M5-08); a value the list doesn't know (an old or edited address) is ignored, never an error page
        // who booked it: a channel, or one of the provider's own members (only its own bookings match)
        bookedBy: z.union([z.enum(['online', 'staff', 'provider']), z.string().uuid()]).optional().catch(undefined),
        method: z.enum(METHODS).optional().catch(undefined),
        // on the price shown (gross_pence), in pence
        minPence: z.number().int().min(0).max(100_000_000).optional().catch(undefined),
        maxPence: z.number().int().min(0).max(100_000_000).optional().catch(undefined),
        // on the day the list sorts by (paid, or made), as UK days
        from: day.optional().catch(undefined),
        to: day.optional().catch(undefined),
      }),
    )
    .query(async ({ ctx, input }) => {
      if (input.minPence != null && input.maxPence != null && input.minPence > input.maxPence)
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'The lowest price can’t be more than the highest. Change one of them.' })
      checkDayRange(input.from, input.to)
      const booked = !input.bookedBy ? sql`true` : ['online', 'staff', 'provider'].includes(input.bookedBy) ? sql`o.channel = ${input.bookedBy}` : sql`(o.channel = 'provider' and o.booked_by = ${input.bookedBy}::uuid)`
      const when = sql`coalesce(p.paid_at, o.created_at)`
      const where = [
        sql`o.provider_id = ${input.organisationId}::uuid`,
        LISTED,
        ...words(input.q).map((w) => sql`(o.ref ilike ${like(w)} or o.buyer_name ilike ${like(w)} or o.buyer_email ilike ${like(w)} or exists (select 1 from public.payments bp where bp.id = o.payment_id and bp.ref ilike ${like(w)}))`),
        input.status ? sql`o.status = ${input.status}::order_status` : sql`true`,
        booked,
        input.method ? sql`o.method = ${input.method}::payment_method` : sql`true`,
        input.minPence != null ? sql`o.gross_pence >= ${input.minPence}` : sql`true`,
        input.maxPence != null ? sql`o.gross_pence <= ${input.maxPence}` : sql`true`,
        input.from ? sql`${when} >= (${input.from}::date)::timestamp at time zone 'Europe/London'` : sql`true`,
        input.to ? sql`${when} < (${input.to}::date + 1)::timestamp at time zone 'Europe/London'` : sql`true`,
        input.courseId ? sql`o.course_id = ${input.courseId}` : sql`true`,
        input.cohortId ? sql`o.cohort_id = ${input.cohortId}::uuid` : sql`true`,
      ]
      const cond = sql.join(where, sql` and `)
      // what the filters can offer: only what this provider's orders (for this course or date) have, so no choice can only ever show
      // "No orders". Members: the provider's own bookings' members (from the orders, so one who has left is still there)
      const scope = sql`o.provider_id = ${input.organisationId}::uuid and ${LISTED} and ${input.courseId ? sql`o.course_id = ${input.courseId}` : sql`true`} and ${input.cohortId ? sql`o.cohort_id = ${input.cohortId}::uuid` : sql`true`}`
      const [rows, [{ total, any }], [offer], members] = await Promise.all([
        ctx.db.execute<OrderRow>(sql`select ${ORDER} from ${ORDER_FROM} where ${cond} order by coalesce(p.paid_at, o.created_at) desc, o.ref limit ${PER_PAGE} offset ${(input.page - 1) * PER_PAGE}`),
        ctx.db.execute<{ total: number; any: boolean }>(sql`
          select (select count(*) from ${ORDER_FROM} where ${cond})::int total,
                 exists (select 1 from public.orders o where o.provider_id = ${input.organisationId}::uuid and ${LISTED}
                   and ${input.courseId ? sql`o.course_id = ${input.courseId}` : sql`true`} and ${input.cohortId ? sql`o.cohort_id = ${input.cohortId}::uuid` : sql`true`}) any`),
        ctx.db.execute<{ channels: string[] | null; methods: string[] | null }>(sql`
          select array_agg(distinct o.channel) channels, array_agg(distinct o.method::text) methods from public.orders o where ${scope}`),
        ctx.db.execute<{ id: string; name: string | null }>(sql`
          select distinct o.booked_by id, ${memberName(sql.raw('o.booked_by'))} name
          from public.orders o where ${scope} and o.channel = 'provider' and o.booked_by is not null`),
      ])
      // `any`: whether there is any order at all (for this course or date), so an empty list says "no orders yet" or "none match"
      return {
        orders: rows.map(orderOf),
        total,
        perPage: PER_PAGE,
        any,
        filters: {
          channels: offer?.channels ?? [],
          methods: offer?.methods ?? [],
          members: members.filter((m) => m.name).map((m) => ({ id: m.id, name: m.name! })).sort((a, b) => a.name.localeCompare(b.name)),
        },
      }
    }),

  // One order: what was booked (the course, the date as it stands, the package, its learners), who booked it, and, for the roles
  // that view finance, what the provider earns from it
  get: orgProcedure('provider.orders.view')
    // an order's number as stored (RT-2026-123456; older and test orders have others)
    .input(z.object({ ref: z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9-]+$/) }))
    .query(async ({ ctx, input }) => {
      const [o] = await ctx.db.execute<
        OrderRow & {
          payment_ref: string | null
          buyer_phone: string | null
          billing_line1: string | null
          billing_city: string | null
          billing_postcode: string | null
          company_role: string | null
          company_size: string | null
          package_name: string | null; package_includes: { id: number; name: string; dated: boolean }[] | null
          unit_pence: number
          discount_pence: number
          fee_bps: number
          commission_bps: number
          k_method: string | null
          method_name: string | null
          sessions: Session[] | null
          ends_on: string | null
          join_url: string | null
          date_cancelled: boolean
          venue_name: string | null
          venue_street: string | null
          venue_city: string | null
          venue_postcode: string | null
        }
      >(sql`
        select ${ORDER}, p.ref payment_ref, o.buyer_phone, o.billing_line1, o.billing_city, o.billing_postcode, o.company_role, o.company_size, o.package_name, o.package_includes,
          o.unit_pence, o.discount_pence, o.fee_bps, o.commission_bps, k.method k_method, dm.name method_name, k.sessions,
          coalesce(k.ends_on, o.starts_on)::text ends_on, k.join_url, k.cancelled_at is not null date_cancelled,
          v.name venue_name, v.street venue_street, v.city venue_city, v.postcode venue_postcode
        from ${ORDER_FROM}
        left join public.delivery_methods dm on dm.slug = k.method
        left join public.venues v on v.id = k.venue_id
        where o.ref = ${input.ref} and o.provider_id = ${input.organisationId}::uuid and ${LISTED}`)
      if (!o) throw new TRPCError({ code: 'NOT_FOUND', message: `Order ${input.ref} was not found.` })
      const learners = await ctx.db.execute<{ first_name: string; last_name: string; email: string; phone: string | null; key: string; first_aid: FirstAid }>(sql`
        select d.id key, d.first_name, d.last_name, d.email, d.phone, d.first_aid from public.order_delegates d where d.order_id = ${o.id}::uuid
        order by lower(d.first_name), lower(d.last_name), d.id`)
      // what was given back (refunds, a cancellation, a lost dispute): to the buyer, and off the provider's share
      const [back] = await ctx.db.execute<{ gross: number; discount: number; provider: number }>(sql`
        select coalesce(sum(gross_pence), 0)::int gross, coalesce(sum(discount_pence), 0)::int discount, coalesce(sum(provider_pence), 0)::int provider
        from public.ledger_entries where order_id = ${o.id}::uuid and ${givenBackLine()}`)
      const finance = can(ctx.actor, 'provider.finance.view', { organisationId: input.organisationId })
      const split = splitOf(o.gross_pence, o.fee_bps, o.commission_bps)
      // first aid bought for learners who needed it (decided 14 Dec 2026): the provider arranges each one's date
      const extras = (await extrasOf(ctx.db, [o.id])).get(o.id) ?? []
      const history = await historyOf(ctx.db, o, finance)
      return {
        ...orderOf(o),
        // the booking it belongs to (BK-…), which a payment link's steps name (M5-38)
        paymentRef: o.payment_ref,
        customer: { name: o.buyer_name, email: o.buyer_email, phone: o.buyer_phone, company: o.buyer_company, companyRole: o.company_role, companySize: o.company_size, address: [o.billing_line1, o.billing_city, o.billing_postcode].filter(Boolean).join(', ') || null },
        packageName: o.package_name,
        packageIncludes: o.package_includes ?? null,
        unitPence: o.unit_pence,
        // the price of each first aid for the roles that see money; every role sees who has it and its reference
        extras: extras.map((x) => ({ ref: x.ref, name: x.name, learner: x.learner ?? `Place ${x.place}`, refunded: x.refunded, pricePence: finance ? x.pricePence : null })),
        date: o.cohort_id
          ? { id: o.cohort_id, method: o.k_method, methodName: o.method_name, startsOn: o.starts_on, endsOn: o.ends_on, sessions: o.sessions ?? [], cancelled: o.date_cancelled, venue: o.venue_name ? { name: o.venue_name, street: o.venue_street, city: o.venue_city, postcode: o.venue_postcode } : null, joinUrl: o.join_url }
          : null,
        // the learners named on it; an old or staff booking for one place with none: its buyer, as the Learners page lists them
        learners: learners.length
          ? learners.map((l) => ({ key: l.key, name: `${l.first_name} ${l.last_name}`.trim(), email: l.email, phone: l.phone, firstAid: l.first_aid, firstAidRef: extras.find((x) => x.delegateId === l.key && !x.refunded)?.ref ?? null }))
          : o.quantity === 1
            ? [{ key: o.id, name: o.buyer_name, email: o.buyer_email.toLowerCase(), phone: o.buyer_phone }]
            : [],
        // given back to the buyer: money, so for the roles that view finance only (M5-09); what they paid less what they got back is
        // theirs to see in their account
        refundedPence: finance ? -(back.gross - back.discount) : null,
        // refunds, cancellations and disputes on it, newest first (M5-09)
        history,
        money: finance
          ? {
              pricePence: split.grossPence,
              // Read Training's discount (a coupon or Skill Saver): it pays the provider the full price (plan D4)
              discountPence: o.discount_pence,
              feePence: split.feePence,
              feeBps: o.fee_bps,
              commissionPence: split.commissionPence,
              commissionBps: o.commission_bps,
              sharePence: split.providerPence,
              // refunds come off the provider's share; the card fee isn't given back (plan M13)
              givenBackPence: -back.provider,
              earningPence: split.providerPence + back.provider,
            }
          : null,
      }
    }),
})

export const providerLearnersRouter = createTRPCRouter({
  // Learners: one per email across the provider's orders (a tutor: on their own dates), A to Z by default, 10 a page; found by
  // name, email or phone; for one course (the course overview's Learners tab)
  list: orgProcedure('provider.workspace.open')
    .input(listInput.extend({ sort: z.enum(['name', 'email', 'bookings', 'last']).default('name'), dir: z.enum(['asc', 'desc']).default('asc') }))
    .query(async ({ ctx, input, path }) => {
      const scope = await learnerScope(ctx, input.organisationId, path)
      // the course (the Learners page's filter, or the course overview's tab) and the date, applied to `seen` below
      const filter = [
        input.courseId ? sql`course_id = ${input.courseId}` : sql`true`,
        input.cohortId ? sql`cohort_id = ${input.cohortId}::uuid` : sql`true`,
      ]
      // by name, email or phone, or a course they booked with this provider (its title as booked; OR-16, the brief's step 3): from
      // `seen`, so only the places this person may see (a tutor: their own dates), with the same statuses as the list
      const found = words(input.q).map((w) => sql`(g.name ilike ${like(w)} or g.email ilike ${like(w)} or coalesce(g.phone, '') ilike ${like(w)} or regexp_replace(coalesce(g.phone, ''), '[[:space:]]', '', 'g') ilike ${like(w)}
        or exists (select 1 from seen s where s.email = g.email and s.course_title ilike ${like(w)}))`)
      const dir = sql.raw(input.dir === 'desc' ? 'desc' : 'asc')
      const order = { name: sql`lower(g.name) ${dir}, g.email`, email: sql`g.email ${dir}`, bookings: sql`g.bookings ${dir}, lower(g.name)`, last: sql`g.last_at ${dir}, lower(g.name)` }[input.sort]
      // `seen`: every place this person may see (a tutor: the dates they teach, learnerScope); `mine`: those the course or date filter
      // keeps. A learner's courses come from `seen`, so the column shows all of theirs even while the list is filtered to one course
      // (M5-10), and the filter's courses are the ones in `seen`
      const seenCte = sql`
        with ${places(input.organisationId)},
        seen as (
          select pl.*, o.created_at at, o.course_id, o.course_title, o.status::text order_status, o.cohort_id
          from places pl join public.orders o on o.id = pl.order_id left join public.cohorts k on k.id = o.cohort_id
          where ${scope}
        )`
      // one page of the list (10 learners, with the total of all that match)
      const pageOf = (page: number) =>
        ctx.db.execute<{ key: string; name: string; email: string; phone: string | null; bookings: number; last_at: string; total: number; courses: { id: number; title: string; live: boolean; cancelled: boolean }[] | null }>(sql`
          ${seenCte},
          mine as (select * from seen where ${sql.join(filter, sql` and `)}),
          g as (
            select email,
              (array_agg(key order by at desc, key))[1] key,
              (array_agg(btrim(first_name || ' ' || coalesce(last_name, '')) order by at desc, key))[1] name,
              (array_agg(phone order by at desc, key) filter (where phone is not null))[1] phone,
              count(*)::int bookings, max(at) last_at
            from mine group by email
          ),
          -- each learner's courses (one per course: the latest title as booked; live: still booked on it; otherwise refunded or
          -- cancelled), live first, then the latest booked
          cs as (
            select email, course_id, (array_agg(course_title order by at desc))[1] title,
              bool_or(order_status in ('paid', 'part_refunded')) live, bool_or(order_status = 'cancelled') cancelled, max(at) last
            from seen group by email, course_id
          )
          select g.*, count(*) over ()::int total,
            (select json_agg(json_build_object('id', cs.course_id, 'title', cs.title, 'live', cs.live, 'cancelled', cs.cancelled) order by cs.live desc, cs.last desc)
             from cs where cs.email = g.email) courses
          from g
          where ${found.length ? sql.join(found, sql` and `) : sql`true`}
          order by ${order}
          limit ${PER_PAGE} offset ${(page - 1) * PER_PAGE}`)
      const [first, courseOptions] = await Promise.all([
        pageOf(input.page),
        // the courses the filter offers: the ones these learners booked (a tutor: on their own dates), A to Z by their latest title
        ctx.db.execute<{ id: number; title: string }>(sql`
          ${seenCte}
          select course_id id, (array_agg(course_title order by at desc))[1] title from seen group by course_id order by lower((array_agg(course_title order by at desc))[1])`),
      ])
      // past the last page (an old address, or fewer learners match now): the last page, as the other lists do (OR-12), never an
      // empty page while learners match
      let rows = first
      let at = input.page
      if (!rows.length && input.page > 1) {
        const head = await pageOf(1)
        at = Math.max(1, Math.ceil((head[0]?.total ?? 0) / PER_PAGE))
        rows = at === 1 ? head : await pageOf(at)
      }
      return {
        learners: rows.map((r) => ({
          key: r.key,
          name: r.name,
          email: r.email,
          phone: r.phone,
          bookings: r.bookings,
          lastAt: new Date(r.last_at).toISOString(),
          // refunded or cancelled ones say so (H3), after the ones they are still booked on
          courses: (r.courses ?? []).map((c) => ({ id: c.id, title: c.title, state: c.live ? null : c.cancelled ? ('cancelled' as const) : ('refunded' as const) })),
        })),
        total: rows[0]?.total ?? 0,
        perPage: PER_PAGE,
        page: at,
        filters: { courses: courseOptions.map((c) => ({ id: c.id, title: c.title })) },
      }
    }),

  // A date's learners (the date page's Learners card): one row per place, with its order and status
  onDate: orgProcedure('provider.workspace.open')
    .input(z.object({ cohortId: z.string().uuid() }))
    .query(async ({ ctx, input, path }) => {
      const scope = await learnerScope(ctx, input.organisationId, path)
      const rows = await ctx.db.execute<{ key: string; first_name: string; last_name: string | null; email: string; phone: string | null; ref: string; status: string; package_name: string | null; package_includes: { id: number; name: string; dated: boolean }[] | null; first_aid: FirstAid; first_aid_ref: string | null }>(sql`
        with ${places(input.organisationId)}
        select pl.key, pl.first_name, pl.last_name, pl.email, pl.phone, o.ref, o.status::text status, o.package_name, o.package_includes, pl.first_aid, pl.first_aid_ref
        from places pl join public.orders o on o.id = pl.order_id join public.cohorts k on k.id = o.cohort_id
        where o.cohort_id = ${input.cohortId}::uuid and ${scope}
        order by lower(pl.first_name), lower(coalesce(pl.last_name, '')), pl.key`)
      // the orders on the date with places but no names (a staff booking for several people)
      const [unnamed] = await ctx.db.execute<{ places: number }>(sql`
        select coalesce(sum(o.quantity), 0)::int places from public.orders o join public.cohorts k on k.id = o.cohort_id
        where o.cohort_id = ${input.cohortId}::uuid and o.provider_id = ${input.organisationId}::uuid and o.status in ('paid', 'part_refunded') and o.quantity > 1
          and not exists (select 1 from public.order_delegates d where d.order_id = o.id) and ${scope}`)
      return {
        learners: rows.map((r) => ({ key: r.key, name: `${r.first_name} ${r.last_name ?? ''}`.trim(), email: r.email, phone: r.phone, orderRef: r.ref, status: r.status, packageName: r.package_name, packageIncludes: r.package_includes ?? null, firstAid: r.first_aid, firstAidRef: r.first_aid_ref })),
        unnamedPlaces: unnamed.places,
        // a tutor can't open orders
        orders: can(ctx.actor, 'provider.orders.view', { organisationId: input.organisationId }),
      }
    }),

  // One learner (by a row of theirs, never their email in the address): their details and every booking with this provider
  get: orgProcedure('provider.workspace.open')
    .input(z.object({ key: z.string().uuid() }))
    .query(async ({ ctx, input, path }) => {
      const scope = await learnerScope(ctx, input.organisationId, path)
      const rows = await ctx.db.execute<{
        key: string
        email: string
        first_name: string
        last_name: string | null
        phone: string | null
        ref: string
        at: string
        status: string
        package_name: string | null; package_includes: { id: number; name: string; dated: boolean }[] | null
        course_id: number
        course_title: string
        cohort_id: string | null
        method: string | null
        method_name: string | null
        sessions: Session[] | null
        starts_on: string | null
        ends_on: string | null
        date_cancelled: boolean
        venue_name: string | null
        venue_street: string | null
        venue_city: string | null
        venue_postcode: string | null
        first_aid: FirstAid
        first_aid_ref: string | null
      }>(sql`
        with ${places(input.organisationId)},
        who as (select pl.email from places pl join public.orders o on o.id = pl.order_id left join public.cohorts k on k.id = o.cohort_id where pl.key = ${input.key}::uuid and ${scope})
        select pl.key, pl.email, pl.first_name, pl.last_name, pl.phone, pl.first_aid, pl.first_aid_ref, o.ref, coalesce(p.paid_at, o.created_at) at, o.status::text status, o.package_name, o.package_includes,
          o.course_id, o.course_title, o.cohort_id, k.method, dm.name method_name, k.sessions, coalesce(k.starts_on, o.starts_on)::text starts_on,
          coalesce(k.ends_on, o.starts_on)::text ends_on, k.cancelled_at is not null date_cancelled,
          v.name venue_name, v.street venue_street, v.city venue_city, v.postcode venue_postcode
        from places pl join public.orders o on o.id = pl.order_id
        left join public.payments p on p.id = o.payment_id
        left join public.cohorts k on k.id = o.cohort_id
        left join public.delivery_methods dm on dm.slug = k.method
        left join public.venues v on v.id = k.venue_id
        where pl.email = (select email from who limit 1) and ${scope}
        order by coalesce(p.paid_at, o.created_at) desc, o.ref`)
      if (!rows.length) throw new TRPCError({ code: 'NOT_FOUND', message: 'This learner was not found.' })
      const latest = rows[0]
      return {
        learner: { name: `${latest.first_name} ${latest.last_name ?? ''}`.trim(), email: latest.email, phone: rows.find((r) => r.phone)?.phone ?? null },
        bookings: rows.map((r) => ({
          orderRef: r.ref,
          at: new Date(r.at).toISOString(),
          status: r.status,
          packageName: r.package_name,
          packageIncludes: r.package_includes ?? null,
          firstAid: r.first_aid,
          firstAidRef: r.first_aid_ref,
          course: { id: r.course_id, title: r.course_title },
          date: r.cohort_id
            ? { id: r.cohort_id, method: r.method, methodName: r.method_name, startsOn: r.starts_on, endsOn: r.ends_on, sessions: r.sessions ?? [], cancelled: r.date_cancelled, venue: r.venue_name ? { name: r.venue_name, street: r.venue_street, city: r.venue_city, postcode: r.venue_postcode } : null }
            : null,
        })),
        orders: can(ctx.actor, 'provider.orders.view', { organisationId: input.organisationId }),
      }
    }),
})
