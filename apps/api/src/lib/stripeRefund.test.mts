import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

import { errorKind, findStripeRefund, outcomeOf, refundKey } from './stripeRefund.mjs'

describe('outcomeOf: our row from Stripe\'s refund status', () => {
  it('succeeded → refunded', () => assert.deepEqual(outcomeOf({ status: 'succeeded', failure_reason: null } as never), { status: 'refunded', reason: null }))
  it('pending and requires_action → still approved', () => {
    for (const s of ['pending', 'requires_action']) assert.deepEqual(outcomeOf({ status: s, failure_reason: null } as never), { status: 'approved', reason: null }, s)
  })
  it('failed → failed with Stripe\'s reason', () => assert.deepEqual(outcomeOf({ status: 'failed', failure_reason: 'expired_or_canceled_card' } as never), { status: 'failed', reason: 'expired_or_canceled_card' }))
  it('canceled → failed', () => assert.deepEqual(outcomeOf({ status: 'canceled', failure_reason: null } as never), { status: 'failed', reason: 'canceled' }))
})

describe('refundKey: one key per attempt, never two refunds', () => {
  it('the first attempt, and every automatic retry of it', () => assert.equal(refundKey('r1', { stripeRefundId: null, failed: false }), 'refund-r1'))
  it('after a refund Stripe failed: new for that failure', () => assert.equal(refundKey('r1', { stripeRefundId: 're_9', failed: true }), 'refund-r1-after-re_9'))
  it('after Stripe refused before making one: named by that refusal\'s log line, the same for every press on it (Z1)', () => {
    assert.equal(refundKey('r1', { stripeRefundId: null, failed: true, refusalLogId: '9001' }), 'refund-r1-again-9001')
    assert.equal(refundKey('r1', { stripeRefundId: null, failed: true, refusalLogId: '9001' }), refundKey('r1', { stripeRefundId: null, failed: true, refusalLogId: '9001' }))
    assert.notEqual(refundKey('r1', { stripeRefundId: null, failed: true, refusalLogId: '9002' }), 'refund-r1-again-9001')
  })
  it('after a Stripe server error: named by the log line of that error, whatever came before (the 5xx note)', () => {
    assert.equal(refundKey('r1', { stripeRefundId: null, failed: false, serverErrorLogId: '77' }), 'refund-r1-again-77')
    assert.equal(refundKey('r1', { stripeRefundId: 're_9', failed: true, serverErrorLogId: '78' }), 'refund-r1-again-78')
  })
})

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

describe('findStripeRefund: a refund already made for our row', () => {
  const api = (data: object[]) => ({ refunds: { list: async () => ({ data }) } }) as never
  it('found by our refund_id', async () => assert.equal((await findStripeRefund(api([{ id: 're_1', status: 'pending', metadata: { refund_id: 'r1' } }]), 'pi', 'r1'))?.id, 're_1'))
  it('another row\'s, or one that failed: not ours to reuse', async () => {
    assert.equal(await findStripeRefund(api([{ id: 're_2', status: 'succeeded', metadata: { refund_id: 'r2' } }, { id: 're_3', status: 'failed', metadata: { refund_id: 'r1' } }]), 'pi', 'r1'), null)
  })
})
