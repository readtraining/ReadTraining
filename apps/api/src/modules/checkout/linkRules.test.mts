// A payment link's shared rules (linkRules.mts, after.mts nextStep, M5-38), with no database. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { nextStep } from './after.mjs'
import { LINK_MAX_DECLINES, linkState } from './linkRules.mjs'
import { MAX_DECLINES } from './paid.mjs'

describe('linkState: what a payment link is now', () => {
  const live = { status: 'pending', held: true }
  it('open while its hold runs', () => assert.equal(linkState(live, 0, null), 'open'))
  it('four refused cards: still open; the fifth stops it', () => {
    assert.equal(linkState(live, LINK_MAX_DECLINES - 1, null), 'open')
    assert.equal(linkState(live, LINK_MAX_DECLINES, null), 'stopped')
  })
  it('the same number as the webhook’s', () => assert.equal(LINK_MAX_DECLINES, MAX_DECLINES))
  it('can’t be paid (decision G) wins over the refused cards', () => assert.equal(linkState(live, 9, 'This date has been cancelled.'), 'blocked'))
  it('its hold over: ended, whatever else', () => assert.equal(linkState({ status: 'pending', held: false }, 0, null), 'ended'))
  it('cancelled: cancelled (its own words, outside review #8); failed: ended; paid; refunded', () => {
    assert.equal(linkState({ status: 'cancelled', held: false }, 0, null), 'cancelled')
    assert.equal(linkState({ status: 'failed', held: false }, 0, null), 'ended')
    assert.equal(linkState({ status: 'paid', held: false }, 0, null), 'paid')
    assert.equal(linkState({ status: 'refunded', held: false }, 0, null), 'refunded')
  })
})

describe('nextStep for a payment link: never the checkout’s “back to your basket”', () => {
  const b = (status: string, declines = 0) => ({ status, declines, cancelledAfterDeclines: false, refundWhy: null, link: true })
  it('waiting: its link email', () => assert.deepEqual(nextStep(b('pending')), { do: 'link_waiting' }))
  it('ended at its deadline, even after refused cards: “your payment link has ended”', () => {
    assert.deepEqual(nextStep(b('failed')), { do: 'link_ended' })
    assert.deepEqual(nextStep(b('failed', 3)), { do: 'link_ended' })
  })
  it('cancelled by its sender: nothing', () => assert.deepEqual(nextStep(b('cancelled')), { do: 'nothing' }))
  it('paid: booked; a late payment refunded: the refund email', () => {
    assert.deepEqual(nextStep(b('paid')), { do: 'booked' })
    assert.equal(nextStep({ ...b('refunded'), refundWhy: 'places_gone' }).do, 'failed')
  })
  it('a checkout (not a link) is unchanged: a refused card then ended says not completed', () =>
    assert.deepEqual(nextStep({ status: 'failed', declines: 1, cancelledAfterDeclines: false, refundWhy: null }), { do: 'failed', why: 'declined' }))
})
