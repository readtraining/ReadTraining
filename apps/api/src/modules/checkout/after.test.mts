// What follows a change to a booking's payment (after.mts), with no database: which emails its state calls for. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { nextStep } from './after.mjs'

const b = (over = {}) => ({ status: 'pending', declines: 0, cancelledAfterDeclines: false, refundWhy: null, ...over })

describe('nextStep: the emails a booking’s state calls for', () => {
  it('paid: the booking emails', () => assert.deepEqual(nextStep(b({ status: 'paid' })), { do: 'booked' }))
  it('refunded in full after paying (its reason kept)', () => {
    assert.deepEqual(nextStep(b({ status: 'refunded', refundWhy: 'places_gone' })), { do: 'failed', why: 'places_gone' })
    assert.deepEqual(nextStep(b({ status: 'refunded', refundWhy: 'wrong_amount' })), { do: 'failed', why: 'wrong_amount' })
    // a late payer already on the date (F3), or a date changed since Pay (F2)
    assert.deepEqual(nextStep(b({ status: 'refunded', refundWhy: 'learner_booked' })), { do: 'failed', why: 'learner_booked' })
    assert.deepEqual(nextStep(b({ status: 'refunded', refundWhy: 'date_changed' })), { do: 'failed', why: 'date_changed' })
  })
  it('cancelled after too many refused cards: not completed', () => assert.deepEqual(nextStep(b({ status: 'cancelled', cancelledAfterDeclines: true, declines: 5 })), { do: 'failed', why: 'too_many_declines' }))
  it('its hold ran out after a refused card: not completed', () => assert.deepEqual(nextStep(b({ status: 'failed', declines: 1 })), { do: 'failed', why: 'declined' }))
  it('nothing for a booking still being paid (a first refused card: the learner may try another), simply left, or replaced', () => {
    assert.deepEqual(nextStep(b({ declines: 1 })), { do: 'nothing' })
    assert.deepEqual(nextStep(b({ status: 'failed' })), { do: 'nothing' })
    assert.deepEqual(nextStep(b({ status: 'cancelled' })), { do: 'nothing' })
  })
})
