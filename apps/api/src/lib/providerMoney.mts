import { TRPCError } from '@trpc/server'

import { sql, type SQL } from '@readtraining/db'

import type { db as Db } from './db.mjs'

// A provider's own ledger lines, read ONE way (architecture review A2, "provider-scoped ledger reading"; Phase 5 M5-22 and M5-23;
// stream 2's Phase 7 reuses it, R7-3): the provider's money pages build on this base, never their own copy. Every line once, by its
// type: a sale (`purchase`), a refund, a cancellation or a lost dispute (reversals: their refund row through refund_id), a charge
// (Stripe's dispute fee, when charged), an adjustment, or a payout. What a provider sees: the full price (a discount Read Training paid
// is never shown, nor lowers the earning), the card fee (never given back on a reversal: £0 there, M13), the marketplace fee, the
// earning (`provider_pence`). Never our team's names.

/** The line's day in the UK, as every money page shows and filters it */
export const LONDON_DAY = sql.raw(`(l.at at time zone 'Europe/London')::date`)
/** The provider's ledger lines `l`, with the booking `o` (a sale or reversal) and the payout `w` (a payout line) */
export const PROVIDER_LEDGER_FROM = sql`public.ledger_entries l left join public.orders o on o.id = l.order_id left join public.payouts w on w.id = l.payout_id`
/** A day range typed into an address with its first day after its last: refused in words, never an empty list (the provider's Orders,
 *  money pages and Phase 7 all read it from here) */
/** The words for a first day after the last (one copy: checkDayRange here, and the performance page's rangeOf) */
export const DAYS_REVERSED = 'The first day can’t be after the last day. Change one of them.'
// a day that exists (2026-02-31 matches the pattern but isn't one: outside review #10)
const realDay = (d: string) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d
export function checkDayRange(from?: string | null, to?: string | null): void {
  for (const d of [from, to]) if (d && !realDay(d)) throw new TRPCError({ code: 'BAD_REQUEST', message: `${d} isn’t a real date. Choose another day.` })
  if (from && to && from > to) throw new TRPCError({ code: 'BAD_REQUEST', message: DAYS_REVERSED })
}

/** The lines of one provider, by type and UK day */
export function providerLines(providerId: string, f: { types?: readonly string[]; from?: string; to?: string } = {}): SQL {
  checkDayRange(f.from, f.to)
  return sql.join([
    sql`l.provider_id = ${providerId}::uuid`,
    f.types?.length ? sql`l.type::text in (${sql.join(f.types.map((t) => sql`${t}`), sql`, `)})` : null,
    f.from ? sql`${LONDON_DAY} >= ${f.from}::date` : null,
    f.to ? sql`${LONDON_DAY} <= ${f.to}::date` : null,
  ].filter((x): x is SQL => x !== null), sql` and `)
}

// ---- All transactions (M5-23): the brief's nine columns --------------------------------------------------------------------------
export const TRANSACTION_TYPES = ['purchase', 'refund', 'cancel', 'dispute', 'charge', 'adjust', 'payout'] as const
export type TransactionType = (typeof TRANSACTION_TYPES)[number]
type Line = { id: string; type: TransactionType; on_day: string; gross: number; fee: number; commission: number; earning: number; note: string | null; ref: string | null; course: string | null; payout_ref: string | null }

/** One ledger line as the provider reads it. A charge, an adjustment and a payout have no gross or card fee ("—"): the ledger holds
 *  only what moved between the provider and Read Training (a charge: the marketplace fee and the earning; a payout: the earning). */
export function transactionOf(l: Line) {
  const sale = l.type === 'purchase' || l.type === 'refund' || l.type === 'cancel' || l.type === 'dispute'
  const gross = sale ? l.gross : null
  const fee = sale ? l.fee : null
  return {
    id: String(l.id),
    type: l.type,
    day: l.on_day,
    grossPence: gross,
    feePence: fee,
    netPence: gross === null || fee === null ? null : gross - fee,
    marketplaceFeePence: l.type === 'payout' ? null : l.commission,
    earningPence: l.earning,
    description: descriptionOf(l),
    // the booking (RT-), or the payout (PO-) for a payout line
    reference: l.type === 'payout' ? l.payout_ref : l.ref,
  }
}
/** The line's words for the provider: the course for a sale or reversal; Stripe's dispute fee for a charge; our team's note on an
 *  adjustment (written for the provider); "Paid out" for a payout (never Stripe's transfer id) */
function descriptionOf(l: Line): string {
  if (l.type === 'payout') return 'Paid out to you'
  if (l.type === 'charge') return (l.note ?? '').startsWith('Stripe dispute fee') ? 'Stripe’s dispute fee' : l.note ?? 'Charge'
  if (l.type === 'adjust') return l.note ?? 'Adjustment'
  return l.course ?? ''
}

/** The provider's transactions, newest first, a page of them, with the filter's totals. */
export async function providerLedger(db: Pick<typeof Db, 'execute'>, providerId: string, f: { types?: readonly string[]; from?: string; to?: string; page: number; per: number }) {
  const where = providerLines(providerId, f)
  const [sum] = await db.execute<{ n: number; gross: number; fee: number; commission: number; earning: number }>(sql`
    select count(*)::int n,
      coalesce(sum(l.gross_pence) filter (where l.type in ('purchase', 'refund', 'cancel', 'dispute')), 0)::int gross,
      coalesce(sum(l.fee_pence) filter (where l.type in ('purchase', 'refund', 'cancel', 'dispute')), 0)::int fee,
      coalesce(sum(l.commission_pence) filter (where l.type <> 'payout'), 0)::int commission,
      coalesce(sum(l.provider_pence), 0)::int earning
    from ${PROVIDER_LEDGER_FROM} where ${where}`)
  const page = Math.min(f.page, Math.max(1, Math.ceil(sum.n / f.per)))
  const rows = await db.execute<Line>(sql`
    select l.id, l.type::text type, to_char(${LONDON_DAY}, 'YYYY-MM-DD') on_day, l.gross_pence gross, l.fee_pence fee, l.commission_pence commission,
      l.provider_pence earning, l.note, o.ref, o.course_title course, w.ref payout_ref
    from ${PROVIDER_LEDGER_FROM} where ${where} order by l.at desc, l.id desc limit ${f.per} offset ${(page - 1) * f.per}`)
  return {
    page,
    total: sum.n,
    totals: { grossPence: sum.gross, feePence: sum.fee, netPence: sum.gross - sum.fee, marketplaceFeePence: sum.commission, earningPence: sum.earning },
    transactions: rows.map(transactionOf),
  }
}

// ---- Bookings over a range of UK days (Phase 7, M5-34 Performance) ------------------------------------------------------------
// A provider's bookings and what they came to, from the ledger (Milestone 5, architecture review A2: ONE query shape for "this
// provider's ledger lines", for Performance (M5-34) and the provider's money pages). Nothing is worked out again here: a booking's
// purchase line holds its full price and the provider's share as they were split that day (lib/money.mts splitOf), and each refund,
// cancellation or lost dispute is a line of its own with what it took back (reversalOf). So their sum is what the Orders page shows
// for the booking: its price less what was given back, and "Your earning". A discount Read Training paid is never taken off either.
// The card fee isn't given back (plan M13), so a booking refunded in full leaves the provider's share a little below zero.

/** The ledger lines that belong to a booking; adjustments, charges and payouts are not about one, except the card fee credit below. */
export const BOOKING_LINES = ['purchase', 'refund', 'cancel', 'dispute'] as const

/**
 * SQL: a ledger line (of `alias`, or the bare table) given back on a booking: its refunds, cancellation and lost dispute, and the card
 * fee credit on a refund for a date the provider cancelled (an adjustment carrying its refund: M5-41, plan §3.4, I-M8), which adds back
 * to the provider's share only (its price, discount, fee and commission are £0). ONE expression for every earning that reads a booking's
 * lines: the admin's moneyOf, the provider's order page and Performance (bookingLine), so none shows the fee taken that the ledger and
 * the payout gave back.
 */
export const givenBackLine = (alias?: string) => {
  const a = alias ? `${alias}.` : ''
  return sql.raw(`(${a}type::text in ('refund', 'cancel', 'dispute') or (${a}type = 'adjust' and ${a}refund_id is not null))`)
}
/** SQL: a ledger line that belongs to a booking: its purchase, and what was given back on it (givenBackLine). */
export const bookingLine = (alias?: string) => {
  const a = alias ? `${alias}.` : ''
  return sql.raw(`(${a}type::text in ${`(${BOOKING_LINES.map((t) => `'${t}'`).join(', ')})`} or (${a}type = 'adjust' and ${a}refund_id is not null))`)
}

/** The bookings a provider's pages show: money was taken at some point. Never one still being paid, or whose payment failed. */
export const SHOWN_BOOKINGS = ['paid', 'part_refunded', 'refunded', 'cancelled'] as const

const list = (values: readonly string[]) => sql.raw(`(${values.map((v) => `'${v}'`).join(', ')})`)

/** When a booking counts, as the Orders page lists and filters it: when it was paid, or made (a staff booking has no payment). */
export const BOOKED_AT = sql.raw('coalesce(p.paid_at, o.created_at)')

/** A moment on or after the UK day `from` and before the end of the UK day `to`, right across the clock changes. */
export const onUkDays = (at: SQL, from: string, to: string) =>
  sql`${at} >= (${from}::date)::timestamp at time zone 'Europe/London' and ${at} < (${to}::date + 1)::timestamp at time zone 'Europe/London'`

/**
 * A provider's bookings on these UK days, one row each: `status`, `quantity`, `at`, and the sums of its ledger lines (`gross_pence`: its
 * full price less what was given back; `provider_pence`: the provider's share of that). For a `with … as (…)`. A refund made later comes
 * off the booking it belongs to, whenever it was made.
 */
export const providerBookings = (organisationId: string, from: string, to: string) => sql`
  select o.id, o.status::text status, o.quantity, ${BOOKED_AT} at, coalesce(l.gross_pence, 0) gross_pence, coalesce(l.provider_pence, 0) provider_pence
  from public.orders o left join public.payments p on p.id = o.payment_id
  left join lateral (
    select sum(e.gross_pence) gross_pence, sum(e.provider_pence) provider_pence
    from public.ledger_entries e where e.order_id = o.id and ${bookingLine('e')}
  ) l on true
  where o.provider_id = ${organisationId}::uuid and o.status::text in ${list(SHOWN_BOOKINGS)} and ${onUkDays(BOOKED_AT, from, to)}`
