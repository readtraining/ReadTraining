// What Stripe's payment events mean for a booking (paid.mts), with no database: does the money match the booking, what a successful
// payment does (pay, check places, refund, nothing), and when refused cards cancel a booking. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { MAX_DECLINES, matchOf, onDeclined, onSucceeded } from './paid.mjs'

const booking = (over = {}) => ({ status: 'pending', held: true, intent: 'pi_1', amountPence: 9900, ...over })
const taken = (over = {}) => ({ id: 'pi_1', amountReceived: 9900, currency: 'gbp', livemode: false, ...over })

describe('matchOf: the money Stripe took against the booking', () => {
  it('its own payment, the amount, pounds and test mode: ok', () => assert.equal(matchOf(booking(), taken(), false), 'ok'))
  it('another Stripe payment claiming the booking', () => assert.equal(matchOf(booking(), taken({ id: 'pi_2' }), false), 'other_payment'))
  it('another amount, currency or mode', () => {
    assert.equal(matchOf(booking(), taken({ amountReceived: 100 }), false), 'wrong_amount')
    assert.equal(matchOf(booking(), taken({ currency: 'eur' }), false), 'wrong_amount')
    assert.equal(matchOf(booking(), taken({ livemode: true }), false), 'wrong_amount')
  })
  it('a booking whose Stripe payment isn’t saved yet: judged on the amount', () => assert.equal(matchOf(booking({ intent: null }), taken({ id: 'pi_9' }), false), 'ok'))
})

describe('onSucceeded: what a successful payment does', () => {
  it('within its hold: paid', () => assert.deepEqual(onSucceeded(booking(), 'ok', false), { do: 'pay' }))
  it('already paid or refunded (a repeat): nothing', () => {
    assert.deepEqual(onSucceeded(booking({ status: 'paid' }), 'ok', false), { do: 'nothing' })
    assert.deepEqual(onSucceeded(booking({ status: 'refunded' }), 'ok', false), { do: 'nothing' })
  })
  it('the wrong amount: refunded, never booked', () => assert.deepEqual(onSucceeded(booking(), 'wrong_amount', false), { do: 'refund', why: 'wrong_amount' }))
  it('another Stripe payment: refunded, even when the booking is already paid (it is extra money)', () => {
    assert.deepEqual(onSucceeded(booking(), 'other_payment', false), { do: 'refund', why: 'other_payment' })
    assert.deepEqual(onSucceeded(booking({ status: 'paid' }), 'other_payment', false), { do: 'refund', why: 'other_payment' })
  })
  it('after its hold: its places are counted again (booked if still free)', () => assert.deepEqual(onSucceeded(booking({ held: false }), 'ok', false), { do: 'check_places' }))
  it('a cancelled booking (replaced, or too many declined cards): refunded', () => assert.deepEqual(onSucceeded(booking({ status: 'cancelled', held: false }), 'ok', false), { do: 'refund', why: 'cancelled' }))
  it('its wallet credit already given back: refunded', () => assert.deepEqual(onSucceeded(booking({ held: false }), 'ok', true), { do: 'refund', why: 'wallet_returned' }))
})

describe('onDeclined: refused cards on one booking', () => {
  it(`up to ${MAX_DECLINES - 1} refused cards: the learner can try another card`, () => {
    for (let n = 1; n < MAX_DECLINES; n++) assert.equal(onDeclined(n), 'retry')
  })
  it(`the ${MAX_DECLINES}th: the booking is cancelled (card testing)`, () => {
    assert.equal(MAX_DECLINES, 5)
    assert.equal(onDeclined(MAX_DECLINES), 'cancel')
    assert.equal(onDeclined(MAX_DECLINES + 3), 'cancel')
  })
})
