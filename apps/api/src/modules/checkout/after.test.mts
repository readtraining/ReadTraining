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

describe('nextStep: a late payment we refunded, or tried to (Q1-A, 21 Dec)', () => {
  const late = (o: Partial<Parameters<typeof nextStep>[0]>) => ({ status: 'failed', declines: 0, cancelledAfterDeclines: false, refundWhy: null, lateRefund: true, ...o })
  it('its refund failed at once, after an earlier refused card: never "your card was declined, nothing was charged"', () => assert.deepEqual(nextStep(late({ declines: 1 })), { do: 'nothing' }))
  it('its refund failed at once, no refused card: nothing', () => assert.deepEqual(nextStep(late({})), { do: 'nothing' }))
  it('refunded (at once, or paid back by our team later): the refund email, as before', () => assert.deepEqual(nextStep(late({ status: 'refunded', declines: 2, refundWhy: 'places_gone' })), { do: 'failed', why: 'places_gone' }))
  it('no late refund: a refused card still gets its email', () => assert.deepEqual(nextStep(late({ lateRefund: false, declines: 1 })), { do: 'failed', why: 'declined' }))
})

describe('nextStep: a payment link (M5-38; decision B, 23 Dec)', () => {
  const link = (over = {}) => b({ link: true, ...over })
  it('waiting: its link email', () => assert.deepEqual(nextStep(link()), { do: 'link_waiting' }))
  it('ended unpaid at its deadline: the link ended email', () => assert.deepEqual(nextStep(link({ status: 'failed' })), { do: 'link_ended' }))
  it('cancelled by its sender: the link cancelled email', () => assert.deepEqual(nextStep(link({ status: 'cancelled', linkCancelled: true })), { do: 'link_cancelled' }))
  it('ended by its date being cancelled: nothing here (its own email)', () => assert.deepEqual(nextStep(link({ status: 'cancelled' })), { do: 'nothing' }))
})
