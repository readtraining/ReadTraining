// Whether a booking's buyer can ask for a refund, and where their latest request stands (M5-11, M5-12). The ONE copy of these rules:
// requestRefund decides with it under the order's lock, and the learner's pages show its answer (the Request a refund button, or why
// not, and the request's state), so the page can never offer what the server would refuse. Pure: tested in refundStanding.test.mts.
//
// Can ask while the booking holds money left to give back, nothing is open on it (a request, requested or accepted, or a dispute), no
// earlier request of theirs was refused (the provider's "no" or our team's decline is final: RQ1, RQ2), and the course hasn't ended
// (S1, London days: a date's last day; self-paced, 14 days after buying; a date still to be arranged, any time).

/** What one order's facts are, as `refundFacts` reads them. */
import { leftOf, PAID } from '../../lib/money.mjs'
import { doneKeyOf, type DoneKey } from '../../lib/refundDone.mjs'

export type RefundFacts = {
  status: string
  /** what the buyer paid: the full price less Read Training's discount (pence) */
  paid: number
  /** given back so far: refunds, a cancellation, a lost dispute (pence) */
  given: number
  /** asked for and still open, and held by an open dispute (pence) */
  openRefunds: number
  openDisputes: number
  hasOpenRefund: boolean
  hasOpenDispute: boolean
  refusedBefore: boolean
  /** its date was cancelled by the provider and it waits for the buyer's choice, a full refund or another date (M5-41) */
  choosing?: boolean
  /** the course's last day as a UK day (yyyy-mm-dd), or null when no date is set yet */
  lastDay: string | null
  /** the buyer's latest own request on it, or null */
  latest: { status: string; backVia: string | null; askedPence: number; amountPence: number; providerReply: string | null; requestedBy: string | null; decisionNote?: string | null; outsidePence?: number | null; failureReason?: string | null; byDispute?: boolean } | null
}

export type RefundWhy = 'nothing_left' | 'open' | 'disputed' | 'refused' | 'ended' | 'choosing'
export type RefundState = 'none' | 'requested' | 'accepted' | 'rejected' | 'approved' | 'declined' | 'refunded' | 'recorded' | 'failed' | 'withdrawn'
export type RefundStanding = {
  state: RefundState
  canAsk: boolean
  why: RefundWhy | null
  canWithdraw: boolean
  /** the provider's reply, when it refused or accepted less than was asked */
  providerReply: string | null
  /** our team's reason on their request (H1: the customer and the provider read it): a decline, or a decision instead of the provider */
  ourNote: string | null
  /** how an approved refund goes back (M5-15, Q4): stripe (their card or Klarna account), bank (a transfer), none (their wallet) */
  via: string | null
  /** once refunded: where the money went, the same words as the refund-done email (lib/refundDone.mts) */
  done: DoneKey | null
  askedPence: number | null
  amountPence: number | null
  /** what is left to ask for now */
  leftPence: number
}

/** The words for a refusal, as the server sends them (the page has its own, shorter ones beside the button). */
export const REFUND_REFUSED: Record<RefundWhy, string> = {
  nothing_left: 'This booking has nothing left to refund.',
  open: 'A refund request for this booking is already waiting for a decision.',
  disputed: 'This payment is disputed with your bank, so the dispute decides it. Contact us if you need help.',
  refused: 'A refund for this booking was already refused. Contact us if you disagree.',
  ended: 'This course has ended, so a refund can’t be asked for here. Contact us and we’ll help.',
  choosing: 'The provider cancelled this date. Choose a full refund or another date on your booking’s page.',
}

const HOLDS_MONEY = new Set<string>(PAID)
const ACCEPTED_STATES = new Set(['accepted', 'approved', 'refunded', 'recorded', 'failed'])

export function refundStanding(f: RefundFacts, today: string, userId: string | null): RefundStanding {
  // what is left: the one rule our team's money uses too (lib/money.mts leftOf, architecture review L2)
  const left = leftOf({ status: f.status, paid: f.paid, given: f.given, openRefunds: f.openRefunds, openDisputes: f.openDisputes })
  // in the same order requestRefund has always checked them, so its message is the same as before
  const why: RefundWhy | null = !HOLDS_MONEY.has(f.status)
    ? 'nothing_left'
    : f.choosing
      ? 'choosing'
      : f.hasOpenRefund
      ? 'open'
      : f.hasOpenDispute
        ? 'disputed'
        : f.refusedBefore
          ? 'refused'
          : f.lastDay && f.lastDay < today
            ? 'ended'
            : left <= 0
              ? 'nothing_left'
              : null
  const r = f.latest
  // a refund approved before refunds were automatic has no back_via: settled by hand, shown as refunded (R1)
  const state: RefundState = !r ? 'none' : r.status === 'approved' && !r.backVia ? 'recorded' : (r.status as RefundState)
  const partly = r !== null && r.amountPence < r.askedPence
  return {
    state,
    canAsk: why === null,
    why,
    canWithdraw: r !== null && r.status === 'requested' && userId !== null && r.requestedBy === userId,
    // the provider's reply whenever it gave one (OR-10: the form says the customer sees it, a full accept included)
    providerReply: r ? r.providerReply : null,
    ourNote: r?.decisionNote ?? null,
    via: r?.backVia ?? null,
    done: r && r.status === 'refunded' ? doneKeyOf({ backVia: r.backVia, outsidePence: r.outsidePence ?? null, amountPence: r.amountPence, failureReason: r.failureReason ?? null, byDispute: r.byDispute ?? false }) : null,
    askedPence: r?.askedPence ?? null,
    amountPence: r?.amountPence ?? null,
    leftPence: left,
  }
}
