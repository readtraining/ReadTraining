// The price quote's sums with fixed numbers: no database (priceQuote works only from what it is given). `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { vatIn } from '../../lib/money.mjs'
import { priceQuote, type QuoteCoupon, type QuoteData, type QuoteDate } from './quote.mjs'

// a date on sale far in the future, its provider VAT registered or not
const date = (id: string, over: Partial<QuoteDate> = {}): QuoteDate => ({
  id, course_id: 1000, method: 'classroom', starts_on: '2099-02-01', ends_on: '2099-02-02', capacity: 20, bookable: true, cancelled: false,
  closed: false, course_open: true, method_name: 'Classroom', title: 'SIA Door Supervisor', provider: 'A Provider', providerSlug: 'a-provider',
  pageId: null, category: 'security', pageCategory: null, vatRegistered: true, pricePence: 15000, wasPricePence: null, tiers: null, booked: 0, ...over,
})
const data = (dates: QuoteDate[], coupon: QuoteCoupon | null = null): QuoteData => ({
  today: '2099-01-01', dates: new Map(dates.map((d) => [d.id, d])), selfPaced: new Map(), included: new Map(), coupon,
})
const tenOff: QuoteCoupon = { code: 'TEN', kind: 'percent', value: 10, scope: 'all', categories: [], courses: [], active: true, started: true, ended: false, usedUp: false }

describe('vatIn: the VAT inside a price that includes it (20%)', () => {
  it('is a sixth of the price', () => {
    assert.equal(vatIn(15000), 2500) // £150.00 → £25.00
    assert.equal(vatIn(12000), 2000)
  })
  it('rounds to the nearest penny', () => {
    assert.equal(vatIn(10000), 1667) // £100.00 → £16.666… → £16.67
    assert.equal(vatIn(9999), 1667) // £16.665 → £16.67 (half up)
    assert.equal(vatIn(1), 0)
    assert.equal(vatIn(0), 0)
  })
})

describe('checkout.quote: VAT', () => {
  it('a VAT-registered provider: £150 includes £25.00 VAT, and nothing is added to the total', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a')]))
    assert.equal(q.lines[0].vatPence, 2500)
    assert.equal(q.vatPence, 2500)
    assert.equal(q.totalPence, 15000)
  })
  it('a provider that isn\'t VAT registered: no VAT', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { vatRegistered: false })]))
    assert.equal(q.lines[0].vatPence, 0)
    assert.equal(q.vatPence, 0)
    assert.equal(q.totalPence, 15000)
  })
  it('works on the line\'s whole price: 3 places at £33.33 is £99.99, with £16.67 VAT', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 3 }], data([date('a', { pricePence: 3333 })]))
    assert.equal(q.lines[0].totalPence, 9999)
    assert.equal(q.lines[0].vatPence, 1667)
  })
  it('a basket with a registered and an unregistered provider: VAT only on the registered one', () => {
    const q = priceQuote(
      [{ cohortId: 'a', quantity: 1 }, { cohortId: 'b', quantity: 2 }],
      data([date('a'), date('b', { course_id: 2000, vatRegistered: false, pricePence: 10000 })]),
    )
    assert.deepEqual(q.lines.map((l) => l.vatPence), [2500, 0])
    assert.equal(q.vatPence, 2500)
    assert.equal(q.totalPence, 35000)
  })
  it('a discount Read Training pays for leaves the provider\'s VAT on the full price', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a')], tenOff), 'TEN')
    assert.equal(q.discountPence, 1500)
    assert.equal(q.totalPence, 13500)
    assert.equal(q.lines[0].vatPence, 2500)
  })
  it('a line that can\'t be bought has no VAT and adds none', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }, { cohortId: 'full', quantity: 1 }], data([date('a'), date('full', { course_id: 3000, booked: 20 })]))
    assert.equal(q.lines[1].problem, 'No places left')
    assert.equal(q.lines[1].vatPence, 0)
    assert.equal(q.vatPence, 2500)
  })
  it('a course that isn\'t on sale shows no VAT (nor anything else about it)', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { course_open: false })]))
    assert.equal(q.lines[0].vatPence, 0)
    assert.equal(q.lines[0].provider, null)
  })
  it('an empty basket has no VAT', () => {
    assert.equal(priceQuote([], data([])).vatPence, 0)
  })
})
