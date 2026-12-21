import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

import { disputeFeeOf, disputeFeePayer, shareAll, stripeStepOf } from './disputes.mjs'

describe('stripeStepOf: Stripe\'s dispute steps only move forward (M5-19)', () => {
  it('needs a response < under review < final', () => {
    assert.ok(stripeStepOf('needs_response') < stripeStepOf('under_review'))
    assert.ok(stripeStepOf('under_review') < stripeStepOf('won'))
    assert.equal(stripeStepOf('won'), stripeStepOf('lost'))
    assert.equal(stripeStepOf('warning_closed'), stripeStepOf('lost'))
  })
  it('an inquiry ranks with the dispute step it matches', () => {
    assert.equal(stripeStepOf('warning_needs_response'), stripeStepOf('needs_response'))
    assert.equal(stripeStepOf('warning_under_review'), stripeStepOf('under_review'))
  })
  it('a status Stripe adds later ranks as under review: never over a final one', () => assert.ok(stripeStepOf('something_new') < stripeStepOf('won')))
  it('none yet ranks below everything', () => assert.ok(stripeStepOf(null) < stripeStepOf('needs_response')))
})

describe('disputeFeeOf: the fee from the dispute\'s balance transactions', () => {
  it('nothing withdrawn yet: 0', () => { assert.equal(disputeFeeOf({ balance_transactions: [] }), 0); assert.equal(disputeFeeOf({}), 0) })
  it('withdrawn: the fee', () => assert.equal(disputeFeeOf({ balance_transactions: [{ fee: 2000 }] }), 2000))
  it('won with a countered fee: given back', () => assert.equal(disputeFeeOf({ balance_transactions: [{ fee: 2000 }, { fee: -2000 }] }), 0))
  it('won with the received fee kept', () => assert.equal(disputeFeeOf({ balance_transactions: [{ fee: 2000 }, { fee: 0 }] }), 2000))
})

describe('disputeFeePayer: who pays Stripe\'s fee under the setting (C6)', () => {
  it('off: Read Training, whatever the reason', () => { for (const r of ['fraudulent', 'product_not_received', null]) assert.equal(disputeFeePayer('off', r), 'us') })
  it('provider: the provider, whatever the reason', () => { for (const r of ['fraudulent', 'duplicate', null]) assert.equal(disputeFeePayer('provider', r), 'provider') })
  it('split: the provider for its course or refund', () => { for (const r of ['product_not_received', 'product_unacceptable', 'credit_not_processed']) assert.equal(disputeFeePayer('split', r), 'provider', r) })
  it('split: Read Training for fraud, unrecognised, a duplicate or anything else', () => { for (const r of ['fraudulent', 'unrecognized', 'duplicate', 'general', null]) assert.equal(disputeFeePayer('split', r), 'us', String(r)) })
})

describe('shareAll: the dispute fee shared whole (M19-1)', () => {
  it('a £15 fee on a £10 dispute: all £15 shared, never capped at the amounts', () => assert.equal(shareAll(1500, [1000]).reduce((a, b) => a + b, 0), 1500))
  it('two records: by amount, adding up exactly', () => { const s = shareAll(1500, [1000, 500]); assert.deepEqual(s, [1000, 500]) })
  it('pennies: the remainder goes to the largest fractions', () => { const s = shareAll(100, [1, 1, 1]); assert.equal(s.reduce((a, b) => a + b, 0), 100); assert.deepEqual(s, [34, 33, 33]) })
  it('amounts adding up to 0 (an order already refunded): equal shares, never nothing', () => assert.deepEqual(shareAll(1500, [0, 0]), [750, 750]))
  it('no records: nothing', () => assert.deepEqual(shareAll(1500, []), []))
})
