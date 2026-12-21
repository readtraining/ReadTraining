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
export function checkDayRange(from?: string | null, to?: string | null): void {
  if (from && to && from > to) throw new TRPCError({ code: 'BAD_REQUEST', message: 'The first day can’t be after the last day. Change one of them.' })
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
