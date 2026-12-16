// The daily tidy-up of bookings whose hold ran out (tidy.mts, M4-31), with no database: what Stripe's state of the payment means for ending the
// booking, and the daily job's secret check. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { afterHold, cronAllowed } from './tidy.mjs'

describe('afterHold: an ended booking’s Stripe payment', () => {
  it('no Stripe payment made, or already cancelled: the booking ends', () => {
    assert.equal(afterHold(null), 'end')
    assert.equal(afterHold('canceled'), 'end')
  })
  it('still waiting for a card or a bank check: cancelled in Stripe first, then the booking ends', () => {
    for (const s of ['requires_payment_method', 'requires_confirmation', 'requires_action'] as const) assert.equal(afterHold(s), 'cancel_then_end')
  })
  it('paid at Stripe though we never heard (a missed event, QA 31-1): settled by the late-payment rule', () => assert.equal(afterHold('succeeded'), 'settle'))
  it('still being paid: left for the next run', () => {
    for (const s of ['processing', 'requires_capture'] as const) assert.equal(afterHold(s), 'leave')
  })
  it('asked straight after the hold (a learner’s own booking, F7): a bank’s check or Klarna under way is left; the rest as above', () => {
    assert.equal(afterHold('requires_action', { soon: true }), 'leave')
    assert.equal(afterHold('requires_payment_method', { soon: true }), 'cancel_then_end')
    assert.equal(afterHold('requires_confirmation', { soon: true }), 'cancel_then_end')
    assert.equal(afterHold('succeeded', { soon: true }), 'settle')
    assert.equal(afterHold('processing', { soon: true }), 'leave')
    assert.equal(afterHold(null, { soon: true }), 'end')
  })
})

describe('cronAllowed: Vercel Cron’s secret', () => {
  it('the right secret: allowed', () => assert.equal(cronAllowed('Bearer s3cret-value', 's3cret-value'), true))
  it('a wrong, missing or bare secret: refused', () => {
    assert.equal(cronAllowed('Bearer wrong', 's3cret-value'), false)
    assert.equal(cronAllowed(undefined, 's3cret-value'), false)
    assert.equal(cronAllowed('s3cret-value', 's3cret-value'), false)
  })
  it('no secret set: always refused', () => assert.equal(cronAllowed('Bearer ', ''), false))
})
