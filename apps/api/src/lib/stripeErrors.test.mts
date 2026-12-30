import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

import { errorKind } from './stripeErrors.mjs'

describe('errorKind: wait for a retry, or fail now', () => {
  it('connection, Stripe\'s own trouble, too many requests, our key: later', () => {
    for (const type of ['StripeConnectionError', 'StripeAPIError', 'StripeRateLimitError', 'StripeAuthenticationError', 'StripePermissionError']) assert.equal(errorKind({ type, message: 'x' }).kind, 'later', type)
    assert.equal(errorKind({ type: 'StripeInvalidRequestError', statusCode: 503 }).kind, 'later')
    assert.equal(errorKind(new Error('socket hang up')).kind, 'later')
  })
  it('Stripe refusing this refund: refused, with its code', () => assert.deepEqual(errorKind({ type: 'StripeInvalidRequestError', code: 'charge_already_refunded', statusCode: 400 }), { kind: 'refused', reason: 'charge_already_refunded', server: false }))
  it('a Stripe server error is later and marked server; a connection error is later and not', () => {
    assert.equal(errorKind({ type: 'StripeAPIError', statusCode: 500 }).server, true)
    assert.equal(errorKind({ type: 'StripeConnectionError' }).server, false)
  })
  it('our key reused with other details: refused for a person to look at, never retried every night (Z2)', () => assert.equal(errorKind({ type: 'StripeIdempotencyError', message: 'Keys for idempotent requests can only be used with the same parameters', statusCode: 400 }).kind, 'refused'))
})
