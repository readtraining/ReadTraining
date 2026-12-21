// Stripe's disputes: the small rules, in a file of their own with no imports (M5-19), read by admin/money.mts (the webhook's handlers),
// the fee setting (admin/payouts.mts) and their tests, so no module loads another mid-way.

// disputeFee (C6): who pays Stripe's dispute fee. off: Read Training (nothing charged; until the client decides, Q1, the user 21 Dec);
// provider: the booking's provider; split: the provider when it was about its course or its refund, Read Training for fraud or a duplicate
export const DISPUTE_FEE = ['off', 'split', 'provider'] as const
// Stripe's dispute steps, forward only (M5-19): an older or repeated message never moves a dispute back. A status Stripe adds later
// ranks as under review, and never overwrites a final one.
const STRIPE_STEP: Record<string, number> = { warning_needs_response: 0, needs_response: 0, warning_under_review: 1, under_review: 1, won: 2, lost: 2, warning_closed: 2 }
export const stripeStepOf = (status: string | null) => (status === null ? -1 : STRIPE_STEP[status] ?? 1)
/** Stripe's dispute fee so far: the sum of the fees on the dispute's balance transactions (the "received" fee stays when won; a
 *  "countered" fee comes back, as a negative fee). */
export const disputeFeeOf = (d: { balance_transactions?: { fee: number }[] | null }) => (d.balance_transactions ?? []).reduce((n, b) => n + (b.fee ?? 0), 0)
// the reasons that are about the provider's course or its refund (split: the provider pays those)
const PROVIDER_REASONS = new Set(['product_not_received', 'product_unacceptable', 'credit_not_processed'])
/** `total` shared WHOLE across `weights` (M19-1, the Tester 21 Dec): unlike shareOut (coupons, the wallet, dispute amounts), never
 *  capped at the weights' sum, so a £15 fee on a £10 dispute is all shared; weights adding up to 0 (an order already refunded in full)
 *  share it equally. Largest remainder, so the shares add up to `total` exactly. */
export function shareAll(total: number, weights: number[]): number[] {
  if (!weights.length) return []
  const w = weights.map((x) => Math.max(0, x))
  const sum = w.reduce((a, b) => a + b, 0)
  const ws = sum > 0 ? w : w.map(() => 1)
  const s = sum > 0 ? sum : ws.length
  const raw = ws.map((x) => (total * x) / s)
  const base = raw.map(Math.floor)
  let left = total - base.reduce((a, b) => a + b, 0)
  for (const i of raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, i]) => i)) {
    if (left <= 0) break
    base[i]++
    left--
  }
  return base
}

/** Who pays Stripe's dispute fee under the setting (C6). */
export const disputeFeePayer = (setting: string, reason: string | null): 'provider' | 'us' =>
  setting === 'provider' || (setting === 'split' && reason !== null && PROVIDER_REASONS.has(reason)) ? 'provider' : 'us'
