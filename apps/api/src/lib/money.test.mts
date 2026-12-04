// The money maths (lib/money.mts) with fixed numbers: the split of a purchase, giving money back, and what a provider can be
// paid now. Whole pence throughout. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { payable, reversalOf, splitOf, type Split } from './money.mjs'

// a split as plain numbers (-0, which a reversal of a zero part gives, reads as 0)
const plain = (s: Split) => [s.grossPence + 0, s.feePence + 0, s.commissionPence + 0, s.providerPence + 0]
const add = (a: Split, b: Split): Split => ({
  grossPence: a.grossPence + b.grossPence,
  feePence: a.feePence + b.feePence,
  commissionPence: a.commissionPence + b.commissionPence,
  providerPence: a.providerPence + b.providerPence,
})

describe('splitOf: fee off the gross, commission on what is left, the provider the rest', () => {
  it('£100 at a 3% fee and 20% commission: £3.00 fee, £19.40 commission, £77.60 to the provider', () => {
    // fee 3% of 10000 = 300; net 9700; commission 20% of 9700 = 1940; provider 10000 - 300 - 1940 = 7760
    assert.deepEqual(splitOf(10000, 300, 2000), { grossPence: 10000, feePence: 300, commissionPence: 1940, providerPence: 7760 })
  })
  it('£100 at a 3% fee and 30% commission: £3.00, £29.10, £67.90', () => {
    // net 9700; 30% of 9700 = 2910; provider 10000 - 300 - 2910 = 6790
    assert.deepEqual(splitOf(10000, 300, 3000), { grossPence: 10000, feePence: 300, commissionPence: 2910, providerPence: 6790 })
  })
  it('an odd amount: £99.99 at 3% and 20%', () => {
    // fee 299.97 → 300; net 9699; commission 1939.8 → 1940; provider 9999 - 300 - 1940 = 7759
    assert.deepEqual(splitOf(9999, 300, 2000), { grossPence: 9999, feePence: 300, commissionPence: 1940, providerPence: 7759 })
  })
  it('1p: the fee and commission round to nothing and the provider keeps the penny', () => {
    // fee 0.03 → 0; commission 0.2 → 0
    assert.deepEqual(splitOf(1, 300, 2000), { grossPence: 1, feePence: 0, commissionPence: 0, providerPence: 1 })
  })
  it('£0: nothing to anyone', () => {
    assert.deepEqual(splitOf(0, 300, 2000), { grossPence: 0, feePence: 0, commissionPence: 0, providerPence: 0 })
  })
  it('rounds a half penny up, on the fee', () => {
    // 3% of 150 = 4.5 → 5; net 145; 20% = 29; provider 116
    assert.deepEqual(splitOf(150, 300, 2000), { grossPence: 150, feePence: 5, commissionPence: 29, providerPence: 116 })
  })
  it('rounds a half penny up, on the commission', () => {
    // fee 3% of 5 = 0.15 → 0; net 5; 30% = 1.5 → 2; provider 3
    assert.deepEqual(splitOf(5, 300, 3000), { grossPence: 5, feePence: 0, commissionPence: 2, providerPence: 3 })
  })
  it('the commission is on the net, not the gross', () => {
    // no fee: commission 20% of 10000 = 2000; a 10% fee: commission 20% of 9000 = 1800
    assert.equal(splitOf(10000, 0, 2000).commissionPence, 2000)
    assert.equal(splitOf(10000, 1000, 2000).commissionPence, 1800)
  })
  it('the three parts always add up to the gross exactly, none below zero', () => {
    for (const [fee, commission] of [[300, 2000], [300, 3000], [600, 3000], [295, 1750], [0, 0], [10000, 0], [0, 10000]]) {
      for (let gross = 0; gross <= 2500; gross += 1) {
        const s = splitOf(gross, fee, commission)
        assert.equal(s.feePence + s.commissionPence + s.providerPence, gross, `${gross} at ${fee}/${commission}`)
        assert.ok(s.feePence >= 0 && s.commissionPence >= 0 && s.providerPence >= 0, `${gross} at ${fee}/${commission}`)
      }
    }
  })
})

describe('reversalOf: giving money back as the same split, in negative numbers', () => {
  const order = splitOf(10000, 300, 2000) // 10000 / 300 / 1940 / 7760

  it('a full refund reverses the purchase exactly', () => {
    assert.deepEqual(plain(reversalOf(order, 10000)), [-10000, -300, -1940, -7760])
  })
  it('a part refund is in proportion: a quarter of £100', () => {
    // fee 300 × 2500/10000 = 75; commission 1940 × 0.25 = 485; provider -(2500 - 75 - 485) = -1940
    assert.deepEqual(plain(reversalOf(order, 2500)), [-2500, -75, -485, -1940])
  })
  it('with nothing given back before, the default is the same as passing zeros', () => {
    const zero = { grossPence: 0, feePence: 0, commissionPence: 0, providerPence: 0 }
    assert.deepEqual(reversalOf(order, 4000), reversalOf(order, 4000, zero))
  })
  it('three part refunds that add up to the whole reverse the purchase exactly (no rounding drift)', () => {
    // 3333: fee 99.99 → 100, commission 646.602 → 647, provider -2586
    const r1 = reversalOf(order, 3333)
    assert.deepEqual(plain(r1), [-3333, -100, -647, -2586])
    // 3333 again: the same (still less than the 200 fee and 1293 commission left)
    const r2 = reversalOf(order, 3333, r1)
    assert.deepEqual(plain(r2), [-3333, -100, -647, -2586])
    // the last 3334 is all that is left: it takes the 100 fee and 646 commission left, provider -(3334 - 100 - 646) = -2588
    const r3 = reversalOf(order, 3334, add(r1, r2))
    assert.deepEqual(plain(r3), [-3334, -100, -646, -2588])
    assert.deepEqual(plain(add(add(r1, r2), r3)), [-10000, -300, -1940, -7760])
  })
  it('never gives back more fee than is left (small amounts that each round up)', () => {
    const small = splitOf(10, 3000, 0) // fee 3, commission 0, provider 7
    assert.deepEqual(plain(small), [10, 3, 0, 7])
    // 2p of 10p: fee 3 × 2/10 = 0.6 → 1, three times uses up the 3p fee
    let back = reversalOf(small, 2)
    assert.deepEqual(plain(back), [-2, -1, 0, -1])
    back = add(back, reversalOf(small, 2, back))
    back = add(back, reversalOf(small, 2, back))
    assert.deepEqual(plain(back), [-6, -3, 0, -3])
    // the next 2p would round to 1p of fee again, but none is left
    const fourth = reversalOf(small, 2, back)
    assert.deepEqual(plain(fourth), [-2, 0, 0, -2])
    back = add(back, fourth)
    // the last 2p is the whole remainder
    back = add(back, reversalOf(small, 2, back))
    assert.deepEqual(plain(back), [-10, -3, 0, -7])
  })
  it('refuses more than the order’s gross', () => {
    assert.throws(() => reversalOf(order, 10001), RangeError)
  })
  it('refuses more than is left after a part refund, and accepts exactly what is left', () => {
    const first = reversalOf(order, 2500)
    assert.throws(() => reversalOf(order, 7501, first), RangeError)
    assert.deepEqual(plain(add(first, reversalOf(order, 7500, first))), [-10000, -300, -1940, -7760])
  })
  it('refuses anything once all has been given back', () => {
    const all = reversalOf(order, 10000)
    assert.throws(() => reversalOf(order, 1, all), RangeError)
  })
})

describe('payable: what a provider can be paid now', () => {
  it('the balance less what is held back', () => {
    assert.equal(payable(50000, 12000), 38000)
    assert.equal(payable(50000, 0), 50000)
  })
  it('nothing when the hold is the whole balance', () => {
    assert.equal(payable(12000, 12000), 0)
  })
  it('never below zero', () => {
    assert.equal(payable(2000, 5000), 0)
    assert.equal(payable(-100, 0), 0)
    assert.equal(payable(-100, 500), 0)
  })
})
