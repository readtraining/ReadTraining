import type Stripe from 'stripe'

// Every refund Read Training makes at Stripe goes through here (M5-15): our team's approved refunds and cancellations (refundSend.mts),
// and the late-payment refunds the webhook makes (checkout/paid.mts, which keep their own keys). One way to refund at Stripe: the
// PaymentIntent, the amount (none: all of it), our idempotency key, and our metadata, so a refund can always be matched back to its
// row (M5-16 reads `refund_id` from Stripe's messages). Stripe's refund statuses (docs.stripe.com/api/refunds/object): pending,
// requires_action, succeeded, failed, canceled; a succeeded one can still fail later (a closed card), which M5-16's message records.

/** Stripe's refund failure reasons (docs.stripe.com/refunds#failed-refunds) and our own, in words: the admin email's. The admin pages
 *  word the same codes (apps/web data/admin.js refunds.failureReasons); lib/refundWords.test.mjs keeps the two lists alike. */
export const FAILURE_WORDS: Record<string, string> = {
  lost_or_stolen_card: 'the card was reported lost or stolen',
  expired_or_canceled_card: 'the card has expired or was cancelled',
  charge_for_pending_refund_disputed: 'the customer disputed the payment while the refund was pending',
  insufficient_funds: 'our Stripe balance was too low for 45 days',
  declined: 'Stripe’s banking partner declined it',
  merchant_request: 'it was cancelled at our request',
  canceled: 'it was cancelled at Stripe',
  no_stripe_payment: 'this booking has no Stripe payment to refund',
  charge_already_refunded: 'the payment was already refunded at Stripe',
  charge_disputed: 'the payment is disputed at Stripe',
  // a refund the customer's bank covered only in part by a dispute it decided for them (P3F-1): never sent by Stripe (it would pay all
  // of it); our team pays the rest by hand (Paid back another way)
  dispute_partial: 'the customer’s bank returned part of it through a dispute, so pay the rest by hand',
  // a dispute our team recorded by hand was lost: whether the bank's claim covered this refund can't be told from the record (the user 21 Dec)
  dispute_check: 'the customer’s bank claim on this booking was lost: check whether it covered this refund before paying',
  unknown: 'Stripe gave no reason',
}

/** The few Stripe calls this needs, so tests can stand in for Stripe without a key. */
export type RefundApi = Pick<Stripe, 'refunds'>

export type RefundCall = { intentId: string; amountPence?: number; key: string; metadata: Record<string, string> }

/** One refund at Stripe, under our idempotency key: the same key within Stripe's 24 hours answers the same refund, never a second. */
export function createStripeRefund(api: RefundApi, c: RefundCall): Promise<Stripe.Refund> {
  return api.refunds.create(
    // `attempt`: the key itself, so a message about this refund says which attempt made it (stripe/refunds.mts adopts a refund only when
    // it is the attempt its row is waiting for: architecture review M16-1)
    { payment_intent: c.intentId, ...(c.amountPence !== undefined ? { amount: c.amountPence } : {}), reason: 'requested_by_customer', metadata: { ...c.metadata, attempt: c.key } },
    { idempotencyKey: c.key },
  )
}

/** A refund already made at Stripe for our refund row (a call that reached Stripe but whose answer was never saved), found by our
 *  metadata on the payment's refunds; a failed or cancelled one doesn't count, so it can be tried again. Stripe's key lasts only about
 *  24 hours, so this, not the key, is what stops a retry days later from refunding twice. */
export async function findStripeRefund(api: RefundApi, intentId: string, refundId: string): Promise<Stripe.Refund | null> {
  const list = await api.refunds.list({ payment_intent: intentId, limit: 100 })
  return list.data.find((r) => r.metadata?.refund_id === refundId && r.status !== 'failed' && r.status !== 'canceled') ?? null
}

/** Our refund row's state from Stripe's answer: succeeded → refunded; pending or waiting on the customer → still approved (M5-16's
 *  message moves it on); failed or cancelled → failed, with Stripe's reason. */
export function outcomeOf(r: Pick<Stripe.Refund, 'status' | 'failure_reason'>): { status: 'refunded' | 'approved' | 'failed'; reason: string | null } {
  if (r.status === 'succeeded') return { status: 'refunded', reason: null }
  if (r.status === 'failed') return { status: 'failed', reason: r.failure_reason ?? 'unknown' }
  if (r.status === 'canceled') return { status: 'failed', reason: 'canceled' }
  return { status: 'approved', reason: null }
}

/** The idempotency key for a refund row's call, always the same for the same attempt, never from the clock: two presses of Try again
 *  at once (a double click, two admins) both pass the claim and both find nothing at Stripe, so only one key between them keeps it to
 *  one refund (architecture review Z1). After a Stripe server error since the row last failed, `refund-<id>-again-<that error's log
 *  line>`. Otherwise `refund-<id>` the first time; after a refund Stripe failed, `refund-<id>-after-<that refund's
 *  id>`; after a call Stripe refused before making any refund (no id), `refund-<id>-again-<the activity log line that recorded that
 *  refusal>`: new for each refusal, the same for every press on the same one. */
export function refundKey(refundId: string, last: { stripeRefundId: string | null; failed: boolean; refusalLogId?: number | string | null; serverErrorLogId?: number | string | null }): string {
  // after a Stripe server error (5xx), Stripe answers the same key with that saved error for about a day: the next attempt is a new key,
  // named by that error's log line (the latest one since the row last failed), so two presses after one error still send one key
  if (last.serverErrorLogId) return `refund-${refundId}-again-${last.serverErrorLogId}`
  if (!last.failed) return `refund-${refundId}`
  if (last.stripeRefundId) return `refund-${refundId}-after-${last.stripeRefundId}`
  return `refund-${refundId}-again-${last.refusalLogId ?? 'first'}`
}

/** A Stripe error, sorted: `later` (Stripe couldn't be reached, was busy, or our key can't refund yet: the row waits for a retry) or
 *  `refused` (Stripe answered no to this refund, or our key was reused with other details: trying again won't change it, so the row
 *  fails with Stripe's words for a person to look at). */
export function errorKind(e: unknown): { kind: 'later' | 'refused'; reason: string; server: boolean } {
  const err = e as { type?: string; code?: string; message?: string; statusCode?: number }
  const reason = (err?.code || err?.message || 'unknown').slice(0, 300)
  // an idempotency error (our key reused with other details) never fixes itself, so it is refused for a person to look at, not retried
  // every night (architecture review Z2)
  const later = !err?.type || ['StripeConnectionError', 'StripeAPIError', 'StripeRateLimitError', 'StripeAuthenticationError', 'StripePermissionError'].includes(err.type) || (err.statusCode ?? 0) >= 500
  // `server`: Stripe answered with its own error (5xx), which it keeps for this key; a connection error had no answer, so the key stays
  const server = (err?.statusCode ?? 0) >= 500 || err?.type === 'StripeAPIError'
  return { kind: later ? 'later' : 'refused', reason, server }
}
