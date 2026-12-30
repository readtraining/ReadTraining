// How Read Training reads Stripe's errors, one way for every call that moves money (system review S3, 30 Dec): refunds
// (admin/refundSend.mts) and payouts (admin/payouts.mts send). Stripe's own rule (docs.stripe.com/error-low-level): treat a 500 as
// indeterminate, and never retry it with a new idempotency key until its outcome is known.

/** A Stripe error, sorted: `later` (Stripe couldn't be reached, was busy, or our key can't act yet: wait and retry) or `refused`
 *  (Stripe answered no, or our key was reused with other details: trying again won't change it, so a person looks at Stripe's words).
 *  `server`: Stripe answered with its own error (5xx), whose outcome is unknown (it may have acted) and which it keeps for that key. */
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
