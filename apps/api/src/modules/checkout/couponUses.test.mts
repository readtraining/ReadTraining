import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { couponState } from './couponUses.mjs'

describe('couponState: a limited coupon for the next buyer (F1)', () => {
  const one = { limit: 1, used: 0, reserved: 0, releasable: 0 }
  it('no limit: always free', () => assert.equal(couponState({ ...one, limit: null, used: 50, reserved: 9 }), 'free'))
  it('nothing used or held: free', () => assert.equal(couponState(one), 'free'))
  it('paid uses fill it: used up, whatever is held', () => {
    assert.equal(couponState({ ...one, used: 1 }), 'used_up')
    assert.equal(couponState({ ...one, used: 1, reserved: 1, releasable: 1 }), 'used_up')
  })
  it('its last use held by someone still paying (hold or grace hour): in use', () => assert.equal(couponState({ ...one, reserved: 1 }), 'in_use'))
  it('its last use held only by a booking walked away from: free once Pay ends it', () => assert.equal(couponState({ ...one, releasable: 1 }), 'release'))
  it('held by both kinds: in use (the one still paying wins)', () => assert.equal(couponState({ ...one, reserved: 1, releasable: 1 }), 'in_use'))
  it('room left beside the holds: free', () => {
    assert.equal(couponState({ limit: 3, used: 1, reserved: 1, releasable: 0 }), 'free')
    assert.equal(couponState({ limit: 3, used: 1, reserved: 1, releasable: 1 }), 'release')
    assert.equal(couponState({ limit: 3, used: 2, reserved: 1, releasable: 0 }), 'in_use')
  })
})
