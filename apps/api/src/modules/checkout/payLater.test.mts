// Klarna at checkout (payLater.mts, M4-52), with no database: when it is offered, and how its lines are labelled. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { KLARNA_MAX_PENCE, klarnaFits, payLaterOf } from './payLater.mjs'
import { lineMethod, startInput } from './start.mjs'

describe('payLaterOf and klarnaFits: Klarna from its minimum to Klarna’s own most, only while switched on', () => {
  const on = payLaterOf({ bnplOn: true, bnplMinPence: 7000 })
  it('switched on: from £70 to £8,000', () => {
    assert.deepEqual(on, { minPence: 7000, maxPence: KLARNA_MAX_PENCE })
    assert.equal(klarnaFits(on, 7000), true)
    assert.equal(klarnaFits(on, 6999), false)
    assert.equal(klarnaFits(on, 800_000), true)
    assert.equal(klarnaFits(on, 800_001), false)
  })
  it('switched off: never', () => {
    assert.equal(payLaterOf({ bnplOn: false, bnplMinPence: 7000 }), null)
    assert.equal(klarnaFits(null, 10000), false)
  })
  it('a minimum below £1 counts as £1 (Klarna’s own least)', () => assert.equal(payLaterOf({ bnplOn: true, bnplMinPence: 0 })!.minPence, 100))
})

describe('lineMethod with Klarna: its paid lines are bnpl (its own fee), free and wallet lines stay as they are', () => {
  it('paid with Klarna', () => assert.equal(lineMethod(9900, 0, true), 'bnpl'))
  it('nothing to pay, or all from the wallet', () => {
    assert.equal(lineMethod(0, 0, true), 'free')
    assert.equal(lineMethod(9900, 9900, true), 'wallet')
  })
  it('by card (the default)', () => assert.equal(lineMethod(9900, 0), 'card'))
})

describe('startInput: the way of paying', () => {
  const base = { key: '9c157af2-bb83-4f67-859d-0cfa7e4e0a4c', lines: [{ cohortId: '9c157af2-bb83-4f67-859d-0cfa7e4e0a4c', quantity: 1 }], seenTotalPence: 9900, buyer: { firstName: 'A', lastName: 'B', email: 'a@example.com', phone: '07700 900123', street: '1 Test Street', city: 'London', postcode: 'SW1A 1AA' }, learners: [] }
  it('card unless Klarna is chosen', () => assert.equal(startInput.parse(base).method, 'card'))
  it('Klarna accepted; anything else refused', () => {
    assert.equal(startInput.parse({ ...base, method: 'klarna' }).method, 'klarna')
    assert.equal(startInput.safeParse({ ...base, method: 'paypal' }).success, false)
  })
})
