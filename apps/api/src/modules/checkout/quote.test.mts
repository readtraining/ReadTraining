// The price quote's sums with fixed numbers: no database (priceQuote works only from what it is given). `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { vatIn } from '../../lib/money.mjs'
import { priceQuote, type QuoteCoupon, type QuoteData, type QuoteDate } from './quote.mjs'

// a date on sale far in the future, its provider VAT registered or not
const date = (id: string, over: Partial<QuoteDate> = {}): QuoteDate => ({
  id, course_id: 1000, method: 'classroom', starts_on: '2099-02-01', ends_on: '2099-02-02', capacity: 20, bookable: true, cancelled: false,
  closed: false, course_open: true, method_name: 'Classroom', title: 'SIA Door Supervisor', provider: 'A Provider', providerSlug: 'a-provider',
  pageId: null, category: 'security', pageCategory: null, vatRegistered: true, skillSaver: false, pricePence: 15000, wasPricePence: null, tiers: null, booked: 0, ...over,
})
const data = (dates: QuoteDate[], coupon: QuoteCoupon | null = null, saver: QuoteData['saver'] = null): QuoteData => ({
  today: '2099-01-01', dates: new Map(dates.map((d) => [d.id, d])), selfPaced: new Map(), included: new Map(), coupon, saverOn: true, saverStart: 10, saver,
})
const tenOff: QuoteCoupon = { code: 'TEN', kind: 'percent', value: 10, scope: 'all', categories: [], courses: [], active: true, started: true, ended: false, id: 'c1', state: 'free' }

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

describe('checkout.quote: Skill Saver', () => {
  const L1 = { level: 1, percent: 10 }
  const L2 = { level: 2, percent: 15 }
  const pct = (value: number): QuoteCoupon => ({ ...tenOff, code: `P${value}`, value })
  const amount = (pence: number): QuoteCoupon => ({ ...tenOff, code: 'FIXED', kind: 'amount', value: pence })

  it('a signed-in learner’s level comes off a course in Skill Saver; VAT stays on the full price', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { skillSaver: true })], null, L1))
    assert.equal(q.lines[0].saverPence, 1500)
    assert.deepEqual(q.saver, { level: 1, percent: 10, discountPence: 1500 })
    assert.equal(q.totalPence, 13500)
    assert.equal(q.vatPence, 2500)
  })
  it('every place on the line: 3 places at £33.33 with 15% off is £15.00 off', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 3 }], data([date('a', { skillSaver: true, pricePence: 3333 })], null, L2))
    assert.equal(q.lines[0].saverPence, 1500) // 15% of £99.99 = £14.9985 → £15.00
  })
  it('nothing off a course not in Skill Saver', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a')], null, L2))
    assert.equal(q.lines[0].saverPence, 0)
    assert.equal(q.saver, null)
  })
  it('signed out: nothing off, and the basket asks them to log in, saying what signing in gives', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { skillSaver: true })]))
    assert.equal(q.totalPence, 15000)
    assert.deepEqual(q.saverSignIn, { percent: 10 })
  })
  it('signed out with Level 1 at 0%: still asked to log in (a learner with a level gets theirs), worded for 0%', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], { ...data([date('a', { skillSaver: true })]), saverStart: 0 })
    assert.deepEqual(q.saverSignIn, { percent: 0 })
  })
  it('signed out with no Skill Saver course in the basket: no log-in note', () => {
    assert.equal(priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a')])).saverSignIn, null)
  })
  it('the programme off: no discount, no badge, no log-in note', () => {
    const d = { ...data([date('a', { skillSaver: true })], null, null), saverOn: false }
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], d)
    assert.equal(q.lines[0].skillSaver, false)
    assert.equal(q.saverSignIn, null)
  })
  it('Level 1 at 0%: nothing off, and a coupon still applies', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { skillSaver: true })], tenOff, { level: 1, percent: 0 }), 'TEN')
    assert.equal(q.saver, null)
    assert.equal(q.discountPence, 1500)
  })
  it('a line that can’t be bought gets nothing off', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { skillSaver: true, booked: 20 })], null, L2))
    assert.equal(q.lines[0].saverPence, 0)
  })
  it('a coupon taking off less than Skill Saver isn’t used, and says why', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { skillSaver: true })], pct(10), L2), 'P10')
    assert.equal(q.lines[0].saverPence, 2250)
    assert.equal(q.lines[0].discountPence, 0)
    assert.equal(q.coupon?.problem, 'Your Skill Saver discount saves you more on these courses.')
    assert.equal(q.totalPence, 12750)
  })
  it('a coupon taking off more replaces Skill Saver on that line (never both)', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { skillSaver: true })], pct(20), L2), 'P20')
    assert.equal(q.lines[0].discountPence, 3000)
    assert.equal(q.lines[0].saverPence, 0)
    assert.equal(q.coupon?.problem, null)
    assert.equal(q.totalPence, 12000)
  })
  it('each line gets whichever takes more off', () => {
    const q = priceQuote(
      [{ cohortId: 'a', quantity: 1 }, { cohortId: 'b', quantity: 1 }],
      data([date('a', { skillSaver: true }), date('b', { course_id: 2000 })], pct(10), L2),
      'P10',
    )
    assert.deepEqual(q.lines.map((l) => [l.saverPence, l.discountPence]), [[2250, 0], [0, 1500]])
    assert.equal(q.coupon?.problem, null)
    assert.equal(q.totalPence, 30000 - 2250 - 1500)
  })
  it('a fixed amount is shared again across the lines where it takes off more', () => {
    // £30 off, shared £15 + £15; on line a Skill Saver's £22.50 is more, so line a keeps it and line b gets the whole £30
    const q = priceQuote(
      [{ cohortId: 'a', quantity: 1 }, { cohortId: 'b', quantity: 1 }],
      data([date('a', { skillSaver: true }), date('b', { course_id: 2000 })], amount(3000), L2),
      'FIXED',
    )
    assert.deepEqual(q.lines.map((l) => [l.saverPence, l.discountPence]), [[2250, 0], [0, 3000]])
    assert.equal(q.discountPence, 3000)
    assert.equal(q.totalPence, 30000 - 2250 - 3000)
  })
})

describe('checkout.quote: the VAT inside what the learner pays (the basket’s "Includes VAT" line)', () => {
  it('no discount: the same as the provider’s VAT (£150 → £25.00)', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a')]))
    assert.equal(q.vatPaidPence, 2500)
  })
  it('a 10% coupon: £135 paid includes £22.50; the provider’s VAT stays £25.00 on the full price', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a')], tenOff), 'TEN')
    assert.equal(q.vatPaidPence, 2250)
    assert.equal(q.vatPence, 2500)
  })
  it('Skill Saver 15%: £127.50 paid includes £21.25', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { skillSaver: true })], null, { level: 2, percent: 15 }))
    assert.equal(q.vatPaidPence, 2125)
  })
  it('a 100% coupon: £0 paid includes no VAT (the provider still owes £25.00)', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a')], { ...tenOff, code: 'ALL', value: 100 }), 'ALL')
    assert.equal(q.totalPence, 0)
    assert.equal(q.vatPaidPence, 0)
    assert.equal(q.vatPence, 2500)
  })
  it('a provider that isn’t VAT registered: none either way', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { vatRegistered: false })], tenOff), 'TEN')
    assert.equal(q.vatPaidPence, 0)
  })
  it('a mixed basket adds up line by line, each rounded to the penny', () => {
    const q = priceQuote(
      [{ cohortId: 'a', quantity: 3 }, { cohortId: 'b', quantity: 1 }],
      data([date('a', { pricePence: 3333 }), date('b', { course_id: 2000, vatRegistered: false })], tenOff),
      'TEN',
    )
    // line a: £99.99 less 10% (£10.00) = £89.99, VAT £15.00 (89.99 ÷ 6 = 14.998…); line b: not registered
    assert.deepEqual(q.lines.map((l) => l.vatPaidPence), [1500, 0])
    assert.equal(q.vatPaidPence, 1500)
  })
})

describe('checkout.quote: what kind of coupon answer it is (the basket refuses or keeps the code by it)', () => {
  const one = [{ cohortId: 'a', quantity: 1 }]
  const kindOf = (coupon: QuoteCoupon | null, code: string, d = data([date('a')], coupon)) => priceQuote(one, d, code).coupon?.kind
  it('no such code, or turned off, or not started: invalid', () => {
    assert.equal(kindOf(null, 'NOPE'), 'invalid')
    assert.equal(kindOf({ ...tenOff, active: false }, 'TEN'), 'invalid')
    assert.equal(kindOf({ ...tenOff, started: false }, 'TEN'), 'invalid')
  })
  it('past its last day, or used up: expired', () => {
    assert.equal(kindOf({ ...tenOff, ended: true }, 'TEN'), 'expired')
    assert.equal(kindOf({ ...tenOff, state: 'used_up' }, 'TEN'), 'expired')
  })
  it('its last use reserved by someone still paying: in_use, nothing off; one walked away from: applied (Pay frees it)', () => {
    const inUse = priceQuote(one, data([date('a')], { ...tenOff, state: 'in_use' }), 'TEN').coupon
    assert.equal(inUse?.kind, 'in_use')
    assert.equal(inUse?.discountPence, 0)
    const release = priceQuote(one, data([date('a')], { ...tenOff, state: 'release' }), 'TEN').coupon
    assert.equal(release?.kind, null)
    assert.ok((release?.discountPence ?? 0) > 0)
  })
  it('for other courses: elsewhere', () => {
    assert.equal(kindOf({ ...tenOff, scope: 'courses', courses: [9999] }, 'TEN'), 'elsewhere')
  })
  it('Skill Saver takes more off every line it covers: saver', () => {
    assert.equal(kindOf(tenOff, 'TEN', data([date('a', { skillSaver: true })], tenOff, { level: 2, percent: 15 })), 'saver')
  })
  it('it takes something off: no problem', () => {
    const q = priceQuote(one, data([date('a')], tenOff), 'TEN')
    assert.equal(q.coupon?.kind, null)
    assert.equal(q.coupon?.problem, null)
  })
})

describe('checkout.quote: a fixed coupon against Skill Saver (one line at a time, so none of it is lost needlessly)', () => {
  const L2 = { level: 2, percent: 15 }
  const amount = (pence: number): QuoteCoupon => ({ ...tenOff, code: 'FIXED', kind: 'amount', value: pence })
  const three = [{ cohortId: 'a', quantity: 1 }, { cohortId: 'b', quantity: 1 }, { cohortId: 'c', quantity: 1 }]
  const dates = [date('a', { skillSaver: true }), date('b', { course_id: 2000, skillSaver: true }), date('c', { course_id: 3000, skillSaver: true })]
  it('3 lines at £150, Skill Saver £22.50 each, £40 off: the whole £40 goes on one line (£85 off in all, not £67.50)', () => {
    const q = priceQuote(three, data(dates, amount(4000), L2), 'FIXED')
    assert.deepEqual(q.lines.map((l) => [l.saverPence, l.discountPence]), [[0, 4000], [2250, 0], [2250, 0]])
    assert.equal(q.discountPence + (q.saver?.discountPence ?? 0), 8500)
    assert.equal(q.coupon?.problem, null)
  })
  it('£60 off: two lines of £30 each beat £22.50, the third keeps Skill Saver', () => {
    const q = priceQuote(three, data(dates, amount(6000), L2), 'FIXED')
    assert.deepEqual(q.lines.map((l) => [l.saverPence, l.discountPence]), [[0, 3000], [0, 3000], [2250, 0]])
  })
  it('£20 off on one line: Skill Saver’s £22.50 is more, so the coupon takes nothing and says why', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { skillSaver: true })], amount(2000), L2), 'FIXED')
    assert.equal(q.lines[0].saverPence, 2250)
    assert.equal(q.coupon?.kind, 'saver')
  })
})

describe('checkout.quote: a coupon for courses that can’t be booked right now', () => {
  it('it covers only a full date: says so (and stays applied), nothing off', () => {
    const q = priceQuote([{ cohortId: 'full', quantity: 1 }], data([date('full', { booked: 20 })], tenOff), 'TEN')
    assert.equal(q.coupon?.kind, 'unavailable')
    assert.equal(q.coupon?.problem, 'This code applies only to courses that can’t be booked right now.')
  })
  it('for other courses: “doesn’t apply to the courses in this booking”', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a')], { ...tenOff, scope: 'courses', courses: [9999] }), 'TEN')
    assert.equal(q.coupon?.problem, 'This code doesn’t apply to the courses in this booking.')
  })
})

describe('checkout.quote: the last place (M4-32)', () => {
  it('sold out: "No places left"', () => {
    assert.equal(priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { booked: 20, held: 0 })])).lines[0].problem, 'No places left')
  })
  it('the last places only held by someone paying now: says so, and that they free up if the payment isn’t finished', () => {
    const q = priceQuote([{ cohortId: 'a', quantity: 1 }], data([date('a', { booked: 20, held: 1 })]))
    assert.match(q.lines[0].problem ?? '', /^No places left right now\. Someone is paying for the last place; if they don’t finish, it frees up within 15 minutes\.$/)
    assert.equal(q.totalPence, 0)
  })
  it('some places left but fewer than asked: how many, held or not', () => {
    assert.equal(priceQuote([{ cohortId: 'a', quantity: 3 }], data([date('a', { booked: 18, held: 2 })])).lines[0].problem, 'Only 2 places are left on this date.')
  })
})
