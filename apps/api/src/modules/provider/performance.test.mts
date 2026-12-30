// A provider's performance (performance.mts, M5-34), with no database: its days, and that the ledger's lines add up to the Orders page's
// figures. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { extraReversalOf, reversalOf, splitOf, type Money } from '../../lib/money.mjs'
import { MAX_DAYS, rangeOf, ukToday } from './performance.mjs'

const T = '2026-12-21'
describe('rangeOf: the days, and the same number just before', () => {
  it('nothing asked: this month to today', () => assert.deepEqual(rangeOf({}, T), { range: { from: '2026-12-01', to: T }, before: { from: '2026-11-10', to: '2026-11-30' } }))
  it('the 1st: one day, and the day before', () => assert.deepEqual(rangeOf({}, '2027-01-01'), { range: { from: '2027-01-01', to: '2027-01-01' }, before: { from: '2026-12-31', to: '2026-12-31' } }))
  it('last month, and across the clock changes', () => {
    assert.deepEqual(rangeOf({ from: '2026-11-01', to: '2026-11-30' }, T), { range: { from: '2026-11-01', to: '2026-11-30' }, before: { from: '2026-10-02', to: '2026-10-31' } })
    assert.deepEqual(rangeOf({ from: '2026-03-29', to: '2026-03-30' }, T), { range: { from: '2026-03-29', to: '2026-03-30' }, before: { from: '2026-03-27', to: '2026-03-28' } })
  })
  it('a last day after today is today; one day alone fills in the other', () => {
    assert.deepEqual(rangeOf({ from: '2026-12-20', to: '2026-12-31' }, T), { range: { from: '2026-12-20', to: T }, before: { from: '2026-12-18', to: '2026-12-19' } })
    assert.deepEqual(rangeOf({ from: '2026-12-20' }, T), rangeOf({ from: '2026-12-20', to: T }, T))
    assert.deepEqual(rangeOf({ to: '2026-10-05' }, T), rangeOf({ from: '2026-10-01', to: '2026-10-05' }, T))
  })
  it('refused, in words: the wrong way round, in the future, over a year', () => {
    const says = (from: string, to?: string) => { const r = rangeOf({ from, to }, T); return 'problem' in r ? r.problem : null }
    assert.match(says('2026-12-10', '2026-12-09')!, /after the last day/)
    assert.match(says('2026-12-22', '2026-12-25')!, /after today/)
    assert.equal(says('2025-12-21', T), null) // 366 days
    assert.equal(says('2025-12-20', T), 'Choose up to a year.')
    assert.equal(MAX_DAYS, 366)
  })
  it('today is the UK’s: 00:30 in British Summer Time is already the next day', () => {
    assert.equal(ukToday(new Date('2026-06-30T23:30:00Z')), '2026-07-01')
    assert.equal(ukToday(new Date('2026-12-31T23:30:00Z')), '2026-12-31')
  })
})

// The figures add the ledger's lines; the Orders page works out the split and takes off what was given back (provider/orders.mts). Both
// must always agree, whatever was refunded in whatever pieces, and what is left of the price is never below zero.
describe('the ledger’s lines add up to the Orders page', () => {
  const pieces = [[], [0.3], [0.1, 0.25, 0.4], [1], [0.33, 0.33, 0.34]]
  it('any price, rates, discount and refunds', () => {
    for (const gross of [100, 9_999, 15_001, 123_457]) for (const fee of [0, 290, 600]) for (const commission of [1500, 3000]) for (const off of [0, 0.1, 1]) for (const parts of pieces) {
      const split = splitOf(gross, fee, commission)
      const order: Money = { ...split, discountPence: Math.round(gross * off) }
      const paid = gross - order.discountPence
      const back = { grossPence: 0, feePence: 0, commissionPence: 0, providerPence: 0, discountPence: 0 }
      parts.forEach((share, i) => {
        const whole = parts.reduce((a, b) => a + b, 0) >= 0.999 && i === parts.length - 1
        const left = paid + back.grossPence - back.discountPence
        const r = reversalOf(order, whole ? left : Math.min(left, Math.round(paid * share)), back)
        for (const k of Object.keys(back) as (keyof Money)[]) back[k] += r[k]
      })
      const revenue = split.grossPence + back.grossPence
      assert.ok(revenue >= 0 && revenue <= gross)
      if (parts.length && parts.reduce((a, b) => a + b, 0) >= 0.999) {
        assert.equal(revenue, 0) // given back in full: no revenue, and the card fee is the provider's (plan M13)
        assert.ok(split.providerPence + back.providerPence + split.feePence === 0)
      }
    }
  })
  it('first aid refunded on its own comes off at its price', () => {
    const order: Money = { ...splitOf(20_000, 290, 3000), discountPence: 0 }
    assert.equal(order.grossPence + extraReversalOf(order, 5_000).grossPence, 15_000)
  })
})
