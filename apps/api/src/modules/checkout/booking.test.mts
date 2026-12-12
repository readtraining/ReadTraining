// A booking's confirmation page (booking.mts, M4-33/34), with no database: what each payment status shows. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { bookingInput, stateOf } from './booking.mjs'

describe('stateOf: the page for each payment status', () => {
  it('paid: confirmed', () => assert.equal(stateOf('paid'), 'confirmed'))
  it('pending (being paid, or Stripe’s word not here yet): confirming', () => assert.equal(stateOf('pending'), 'confirming'))
  it('pending, its hold over for the grace hour (nothing more coming; the daily job not run yet, QA 33-2): not completed', () => assert.equal(stateOf('pending', true), 'not_completed'))
  it('failed or cancelled (declined, ended, replaced): not completed', () => {
    assert.equal(stateOf('failed'), 'not_completed')
    assert.equal(stateOf('cancelled'), 'not_completed')
  })
  it('refunded (paid after the place had gone, M15): refunded', () => assert.equal(stateOf('refunded'), 'refunded'))
})

describe('bookingInput: only a booking reference and a view code', () => {
  it('accepts BK-2026-123456 with a 64-character code', () => assert.ok(bookingInput.safeParse({ ref: 'BK-2026-123456', view: 'a'.repeat(64) }).success))
  it('refuses another reference shape, or a code that isn’t a SHA-256 (the raw attempt key never belongs here)', () => {
    assert.equal(bookingInput.safeParse({ ref: 'RT-2026-123456' }).success, false)
    assert.equal(bookingInput.safeParse({ ref: 'BK-2026-123456', view: '9c157af2-bb83-4f67-859d-0cfa7e4e0a4c' }).success, false)
  })
})
