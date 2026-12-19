import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

import { eventStep } from './refunds.mjs'

const row = (status: string, stripe: string | null, failure: string | null = null, via: string | null = 'stripe') => ({ status, back_via: via, stripe_refund_id: stripe, failure_reason: failure })
const re = (id: string, status: string, attempt?: string) => ({ id, status, failure_reason: status === 'failed' ? 'expired_or_canceled_card' : null, metadata: attempt ? { attempt } : {} }) as never

describe('eventStep: a refund message only ever moves its row forward', () => {
  it('no such row: missing', () => assert.equal(eventStep(null, re('re_1', 'succeeded')), 'missing'))
  it('pending, then succeeded: forward', () => assert.equal(eventStep(row('approved', 're_1'), re('re_1', 'succeeded')), 'forward'))
  it('succeeded, then failed later (a closed card): forward', () => assert.equal(eventStep(row('refunded', 're_1'), re('re_1', 'failed')), 'forward'))
  it('canceled: forward to failed', () => assert.equal(eventStep(row('approved', 're_1'), re('re_1', 'canceled')), 'forward'))
  it('the same message twice: same', () => assert.equal(eventStep(row('refunded', 're_1'), re('re_1', 'succeeded')), 'same'))
  it('an older pending message after succeeded: behind', () => assert.equal(eventStep(row('refunded', 're_1'), re('re_1', 'pending')), 'behind'))
  it('an older message after failed: behind', () => assert.equal(eventStep(row('failed', 're_1', 'expired_or_canceled_card'), re('re_1', 'succeeded')), 'behind'))
  it('the message beat our own save (approved, no id yet): adopt', () => assert.equal(eventStep(row('approved', null), re('re_1', 'pending')), 'adopt'))
  it('the Try again\'s new refund, before our save (failed with the old id; its attempt is the one awaited): adopt', () =>
    assert.equal(eventStep(row('failed', 're_old', 'expired_or_canceled_card'), re('re_new', 'succeeded', 'refund-x-after-re_old'), 'refund-x-after-re_old'), 'adopt'))
  it('the Try again\'s new refund after a refusal with no id: adopt', () => assert.equal(eventStep(row('failed', null, 'amount_too_large'), re('re_new', 'pending', 'refund-x-again-5'), 'refund-x-again-5'), 'adopt'))
  it('M16-1: A failed, B failed, then A\'s late success: not the awaited attempt, so other (the row stays failed)', () =>
    assert.equal(eventStep(row('failed', 're_B', 'expired_or_canceled_card'), re('re_A', 'succeeded', 'refund-x'), 'refund-x-after-re_B'), 'other'))
  it('a refund with no attempt label on a failed row: other', () => assert.equal(eventStep(row('failed', 're_old', 'declined'), re('re_new', 'succeeded'), 'refund-x-after-re_old'), 'other'))
  it('an older refund\'s late failure after the Try again\'s new one was saved: other', () => assert.equal(eventStep(row('approved', 're_new'), re('re_old', 'failed')), 'other'))
  it('an older refund\'s late failure while the row is failed: other', () => assert.equal(eventStep(row('failed', 're_new', 'declined'), re('re_old', 'failed')), 'other'))
  it('paid back another way: settled, a late failure never undoes it', () => {
    assert.equal(eventStep(row('refunded', 're_1', 'expired_or_canceled_card'), re('re_1', 'failed')), 'settled')
    assert.equal(eventStep(row('refunded', 're_1', 'expired_or_canceled_card'), re('re_1', 'succeeded')), 'settled')
  })
  it('a row not sent through Stripe, or not approved yet: other', () => {
    assert.equal(eventStep(row('approved', null, null, 'bank'), re('re_1', 'succeeded')), 'other')
    assert.equal(eventStep(row('requested', null, null, null), re('re_1', 'succeeded')), 'other')
  })
})
