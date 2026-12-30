// The money maths (lib/money.mts) with fixed numbers: the split of a purchase, giving money back, and what a provider can be
// paid now. Whole pence throughout. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { extraReversalOf, leftOf, payable, providerShareOf, reversalOf, splitOf, type Money, type Split } from './money.mjs'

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

// an order's money: its full-price split and the discount Read Training paid
const money = (gross: number, feeBps: number, commissionBps: number, discountPence = 0): Money => ({ ...splitOf(gross, feeBps, commissionBps), discountPence })
// a reversal as plain numbers: [gross, discount, fee, commission, provider] (-0 reads as 0)
const rev = (m: Money) => [m.grossPence + 0, m.discountPence + 0, m.feePence + 0, m.commissionPence + 0, m.providerPence + 0]
const sum = (a: Money, b: Money): Money => ({ ...add(a, b), discountPence: a.discountPence + b.discountPence })
const cashOf = (m: Money) => -(m.grossPence - m.discountPence) + 0

describe('reversalOf: giving money back (plan M13: the card fee is never given back)', () => {
  const order = money(10000, 300, 2000) // 10000 / 300 / 1940 / 7760, no discount

  it('a full refund gives back everything but the fee, which comes off the provider: they end £3 down', () => {
    // gross -10000, commission -1940, provider -(10000 - 1940) = -8060; the provider had 7760, so -300 (the fee) is carried
    assert.deepEqual(rev(reversalOf(order, 10000)), [-10000, 0, 0, -1940, -8060])
    assert.equal(order.providerPence + reversalOf(order, 10000).providerPence, -300)
  })
  it('a part refund is in proportion: a quarter of £100', () => {
    // commission 1940 × 0.25 = 485; provider -(2500 - 485) = -2015
    assert.deepEqual(rev(reversalOf(order, 2500)), [-2500, 0, 0, -485, -2015])
  })
  it('with nothing given back before, the default is the same as passing zeros', () => {
    const zero = { grossPence: 0, feePence: 0, commissionPence: 0, providerPence: 0, discountPence: 0 }
    assert.deepEqual(reversalOf(order, 4000), reversalOf(order, 4000, zero))
  })
  it('three part refunds that add up to the whole reverse the purchase exactly (no rounding drift)', () => {
    // 3333: commission 1940 × 0.3333 = 646.6 → 647, provider -2686
    const r1 = reversalOf(order, 3333)
    assert.deepEqual(rev(r1), [-3333, 0, 0, -647, -2686])
    const r2 = reversalOf(order, 3333, r1)
    assert.deepEqual(rev(r2), [-3333, 0, 0, -647, -2686])
    // the last 3334 takes the 646 commission left: provider -(3334 - 646) = -2688
    const r3 = reversalOf(order, 3334, sum(r1, r2))
    assert.deepEqual(rev(r3), [-3334, 0, 0, -646, -2688])
    assert.deepEqual(rev(sum(sum(r1, r2), r3)), [-10000, 0, 0, -1940, -8060])
  })
  it('refuses more than was paid, a negative amount and a part penny', () => {
    assert.throws(() => reversalOf(order, 10001), RangeError)
    assert.throws(() => reversalOf(order, -1), RangeError)
    assert.throws(() => reversalOf(order, 10.5), RangeError)
  })
  it('refuses more than is left after a part refund, and accepts exactly what is left', () => {
    const first = reversalOf(order, 2500)
    assert.throws(() => reversalOf(order, 7501, first), RangeError)
    assert.deepEqual(rev(sum(first, reversalOf(order, 7500, first))), [-10000, 0, 0, -1940, -8060])
  })
  it('refuses anything once all has been given back', () => {
    assert.throws(() => reversalOf(order, 1, reversalOf(order, 10000)), RangeError)
  })
})

describe('reversalOf on a discounted order: the buyer gets back what they paid, the provider gives back on the full price', () => {
  it('the QA case: £100 bought for £80 (Read Training paid £20), invoice, 20%: a full £80 refund leaves the provider owed £0', () => {
    // purchase 10000 / fee 0 / commission 2000 / provider 8000, discount 2000; before the fix the provider kept £16
    const o = money(10000, 0, 2000, 2000)
    const r = reversalOf(o, 8000)
    assert.deepEqual(rev(r), [-10000, -2000, 0, -2000, -8000])
    assert.equal(cashOf(r), 8000)
    assert.equal(o.providerPence + r.providerPence, 0)
  })
  it('the code review case: £100 with £10 off, card 3%, 30%: a full £90 refund; the provider ends down only the £3 fee (was +£6.79)', () => {
    const o = money(10000, 300, 3000, 1000) // 10000 / 300 / 2910 / 6790
    const r = reversalOf(o, 9000)
    assert.deepEqual(rev(r), [-10000, -1000, 0, -2910, -7090])
    assert.equal(cashOf(r), 9000)
    assert.equal(o.providerPence + r.providerPence, -300)
  })
  it('half of what was paid back: half the full-price split and half the discount', () => {
    const o = money(10000, 300, 3000, 1000)
    // £45 of £90: gross 10000 × 4500/9000 = 5000, discount 500, commission 2910 × 5000/10000 = 1455, provider -3545
    const r1 = reversalOf(o, 4500)
    assert.deepEqual(rev(r1), [-5000, -500, 0, -1455, -3545])
    assert.equal(cashOf(r1), 4500)
    // the other £45 is the last piece: everything left
    const r2 = reversalOf(o, 4500, r1)
    assert.deepEqual(rev(r2), [-5000, -500, 0, -1455, -3545])
    assert.deepEqual(rev(sum(r1, r2)), [-10000, -1000, 0, -2910, -7090])
  })
  it('a cancel after a part refund takes all that is left', () => {
    const o = money(10000, 0, 2000, 2000) // paid 8000
    const refund = reversalOf(o, 3000)
    const cancel = reversalOf(o, 5000, refund) // 8000 - 3000 left
    assert.equal(cashOf(refund) + cashOf(cancel), 8000)
    assert.deepEqual(rev(sum(refund, cancel)), [-10000, -2000, 0, -2000, -8000])
  })
  it('a 100% discount (paid by wallet: no card, no fee): cancelling gives back £0 and still reverses the provider’s share', () => {
    const o = money(10000, 0, 2000, 10000)
    const r = reversalOf(o, 0)
    assert.deepEqual(rev(r), [-10000, -10000, 0, -2000, -8000])
    assert.equal(cashOf(r), 0)
    assert.throws(() => reversalOf(o, 1), RangeError)
  })
  it('any mix of part refunds: each gives back exactly its amount, never more discount than there was, and together they reverse the purchase', () => {
    let seed = 7
    const next = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n)
    for (let i = 0; i < 3000; i++) {
      const gross = 1 + next(100000)
      const o = money(gross, [0, 300, 600][next(3)], [0, 1750, 2000, 3000][next(4)], next(gross + 1))
      const paid = o.grossPence - o.discountPence
      let back: Money = { grossPence: 0, feePence: 0, commissionPence: 0, providerPence: 0, discountPence: 0 }
      let given = 0
      while (given < paid) {
        const piece = Math.max(1, Math.min(paid - given, 1 + next(Math.ceil(paid / 3) + 1)))
        const r = reversalOf(o, piece, back)
        assert.equal(cashOf(r), piece, `cash ${i}`)
        assert.equal(r.grossPence, r.feePence + r.commissionPence + r.providerPence, `adds up ${i}`)
        assert.ok(r.grossPence <= 0 && r.discountPence <= 0 && r.commissionPence <= 0 && r.discountPence >= r.grossPence, `signs ${i}`)
        back = sum(back, r)
        assert.ok(-back.discountPence <= o.discountPence && -back.commissionPence <= o.commissionPence && -back.grossPence <= o.grossPence, `never past the purchase ${i}`)
        given += piece
      }
      if (paid === 0) back = reversalOf(o, 0)
      const z = (xs: number[]) => xs.map((x) => x + 0)
      assert.deepEqual(z([back.grossPence, back.discountPence, back.commissionPence, back.providerPence]), z([-o.grossPence, -o.discountPence, -o.commissionPence, -(o.grossPence - o.commissionPence)]), `whole ${i}`)
    }
  })
})

describe('providerShareOf: what a payout holds back for an open refund or dispute', () => {
  it('matches what the reversal would take from the provider', () => {
    const qa = money(10000, 0, 2000, 2000)
    assert.equal(providerShareOf(qa, 8000), -reversalOf(qa, 8000).providerPence) // 8000, was 6400
    const card = money(10000, 300, 3000, 1000)
    assert.equal(providerShareOf(card, 4500), -reversalOf(card, 4500).providerPence) // 3545
  })
  it('nothing for an order the buyer paid nothing for', () => {
    assert.equal(providerShareOf(money(10000, 0, 2000, 10000), 0), 0)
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

describe('extraReversalOf: one learner’s first aid refunded on its own (QA FA14-2)', () => {
  // RT-2026-952601 as the tester booked it: 3 places at £249.99 + 2 first aid at £70 = £889.97, coupon £112.50 on the places,
  // card fee £26.70, commission £172.65
  const order: Money = { grossPence: 88997, discountPence: 11250, feePence: 2670, commissionPence: 17265, providerPence: 69062 }
  it('gives back exactly its price, with no discount part', () => {
    const r = extraReversalOf(order, 7000)
    assert.equal(r.grossPence, -7000)
    assert.equal(r.discountPence, -0)
    assert.equal(r.commissionPence, -1358) // its share of the commission: 17265 × 7000 / 88997
    assert.equal(r.providerPence, -5642) // about £56.42, not the £64.59 the general rule took
    assert.equal(r.feePence, -0)
  })
  it('the rest refunded afterwards still nets the order to its card fee', () => {
    const first = extraReversalOf(order, 7000)
    const rest = reversalOf(order, 88997 - 11250 - 7000, first)
    assert.equal(order.grossPence + first.grossPence + rest.grossPence, 0)
    assert.equal(order.discountPence + first.discountPence + rest.discountPence, 0)
    assert.equal(order.commissionPence + first.commissionPence + rest.commissionPence, 0)
  })
  it('when it is all that is left, it is the last piece', () => {
    const places = reversalOf(order, 88997 - 11250 - 7000)
    const last = extraReversalOf(order, 7000, places)
    assert.equal(order.grossPence + places.grossPence + last.grossPence, 0)
    assert.equal(order.discountPence + places.discountPence + last.discountPence, 0)
  })
})

describe('leftOf: what can still be asked for (the one rule, architecture review L2)', () => {
  const o = { status: 'paid', paid: 10000, given: 0, openRefunds: 0, openDisputes: 0 }
  it('all of what was paid, when nothing was given back or is open', () => assert.equal(leftOf(o), 10000))
  it('less what was given back, an open refund and an open dispute', () => assert.equal(leftOf({ ...o, status: 'part_refunded', given: 2500, openRefunds: 1000, openDisputes: 500 }), 6000))
  it('a part accept lowers an open refund, so what is left rises to match', () => assert.equal(leftOf({ ...o, openRefunds: 4000 }), 6000))
  it('never below 0 (a chargeback recorded in full with a request open)', () => assert.equal(leftOf({ ...o, openRefunds: 10000, openDisputes: 10000 }), 0))
  it('nothing for an order that holds no money', () => {
    for (const status of ['refunded', 'cancelled', 'pending', 'failed']) assert.equal(leftOf({ ...o, status }), 0)
  })
})
