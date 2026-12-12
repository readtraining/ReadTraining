// A saved card as Account › Payment methods shows it (cards.mts, M4-43), with no database or Stripe. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { cardOf } from './cards.mjs'

const pm = (over: Record<string, unknown> = {}) => ({ id: 'pm_1', card: { brand: 'visa', last4: '4242', exp_month: 8, exp_year: 2027 }, billing_details: { name: 'Sam Taylor' }, ...over }) as any

describe('cardOf: only what the page shows, never a number', () => {
  it('brand, last 4 digits, expiry and name; default when it is the customer’s default', () => {
    assert.deepEqual(cardOf(pm(), 'pm_1'), { id: 'pm_1', brand: 'Visa', last4: '4242', expMonth: 8, expYear: 2027, name: 'Sam Taylor', isDefault: true })
    assert.equal(cardOf(pm(), 'pm_2').isDefault, false)
  })
  it('a brand it doesn’t name reads "Card"; no name is null', () => {
    const c = cardOf(pm({ card: { brand: 'other', last4: '1111', exp_month: 1, exp_year: 2030 }, billing_details: { name: null } }), null)
    assert.equal(c.brand, 'Card')
    assert.equal(c.name, null)
  })
})
