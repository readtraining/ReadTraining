// What a dispute means for the provider's money (M5-20, M5-21; the architect's plan §4, R2): ONE rule, read by the dispute emails
// (admin/disputeEmails.mts), the provider's Disputes list and the order page's history (provider/disputes.mts, provider/orders.mts), so
// they never disagree. No imports: pure, tested in disputeMoney.test.mts.
//
//   refunded     the row is £0 (migration 0087): the booking was already refunded, so the earning isn't affected
//   held         open, the booking's earning not paid out yet: held until the bank decides (payouts' OPEN_CASE holds it)
//   at_risk      open, the earning already paid out: if the bank rules for the customer, the provider's share comes off the next payout
//   won          the bank ruled for us: the earning stands
//   lost_unpaid  lost before the earning was paid out: it won't be paid
//   lost_paid    lost after it was paid out: the provider's share comes off the next payout
// plus `refundOnHold`: a refund on the booking waits on the dispute (J1: the send holds while a dispute is open).
//
// `words`: for the emails (never an amount: the booking-notice rule). `listWords`: for the finance roles' list, with the provider's
// share where it applies (`atStakePence`: providerShareOf, the payout hold's own rule; or a lost dispute's own ledger line).

export type DisputeMoneyKey = 'refunded' | 'held' | 'at_risk' | 'won' | 'lost_unpaid' | 'lost_paid'
export type DisputeMoneyFacts = { status: string; amountPence: number; paidOut: boolean; refundOnHold: boolean; atStakePence?: number | null }

export const DISPUTE_MONEY_WORDS: Record<DisputeMoneyKey, string> = {
  refunded: 'This booking was already refunded, so your earning isn’t affected.',
  held: 'This booking’s earning is held until the bank decides.',
  at_risk: 'If the bank rules for the customer, this booking’s earning comes off your next payout.',
  won: 'Not affected: your earning stands.',
  lost_unpaid: 'This booking’s earning won’t be paid.',
  lost_paid: 'This booking’s earning comes off your next payout.',
}
const LIST_WORDS: Partial<Record<DisputeMoneyKey, string>> = {
  held: '{amount} of your earning is held until the bank decides.',
  at_risk: 'If the bank rules for the customer, {amount} comes off your next payout.',
  lost_paid: '{amount} comes off your next payout.',
}
export const REFUND_ON_HOLD = 'The customer’s refund is on hold until the bank decides.'

export function disputeMoneyKey(f: Pick<DisputeMoneyFacts, 'status' | 'amountPence' | 'paidOut'>): DisputeMoneyKey {
  if (f.amountPence <= 0) return 'refunded'
  if (f.status === 'won') return 'won'
  if (f.status === 'lost') return f.paidOut ? 'lost_paid' : 'lost_unpaid'
  return f.paidOut ? 'at_risk' : 'held'
}

const gbp = (pence: number) => `£${(pence / 100).toFixed(2)}`

/** The words for a dispute's money: `words` (emails, no amount) and `listWords` (the finance list, with the provider's share). The
 *  refund on hold is said only while the dispute is open. */
export function disputeMoneyOf(f: DisputeMoneyFacts): { key: DisputeMoneyKey; words: string; listWords: string; refundOnHold: boolean } {
  const key = disputeMoneyKey(f)
  const onHold = f.refundOnHold && f.status === 'open'
  const tail = onHold ? ` ${REFUND_ON_HOLD}` : ''
  const listed = LIST_WORDS[key] && f.atStakePence != null && f.atStakePence > 0 ? LIST_WORDS[key]!.replace('{amount}', gbp(f.atStakePence)) : DISPUTE_MONEY_WORDS[key]
  return { key, words: DISPUTE_MONEY_WORDS[key] + tail, listWords: listed + tail, refundOnHold: onHold }
}

// The bank's reasons and Stripe's steps in words (R3): the emails' copy; the admin's and the provider's pages read the same words
// (apps/web data/admin.js disputes, data/providerWorkspace.js; lib/disputeWords.test.mjs keeps them alike)
export const BANK_REASON_WORDS: Record<string, string> = {
  fraudulent: 'fraud (the card holder didn’t make it)',
  unrecognized: 'not recognised',
  duplicate: 'charged twice',
  product_not_received: 'course not received',
  product_unacceptable: 'course not as described',
  credit_not_processed: 'refund not given',
  subscription_canceled: 'subscription cancelled',
  general: 'other',
}
export const STRIPE_STEP_WORDS: Record<string, string> = {
  needs_response: 'needs a response',
  warning_needs_response: 'inquiry, needs a response',
  under_review: 'under review',
  warning_under_review: 'inquiry under review',
  won: 'won',
  lost: 'lost',
  warning_closed: 'inquiry closed',
}
export const bankReasonWords = (reason: string | null) => (reason ? BANK_REASON_WORDS[reason] ?? reason.replace(/_/g, ' ') : null)
