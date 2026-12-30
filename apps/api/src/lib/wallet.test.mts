import assert from 'node:assert/strict'
import { test } from 'node:test'

import { howBackOf, walletShare, walletShareOf } from './wallet.mjs'

// M4-44 (audit Q5): a refund or cancellation of an order paid from the wallet puts the wallet's share back in it

test('an order paid all from the wallet: a full refund returns all of it', () => {
  assert.equal(walletShareOf(5000, 0, 5000, 0, 5000), 5000)
})

test('paid half by wallet, half by card: a part refund returns the wallet its share', () => {
  assert.equal(walletShareOf(3000, 0, 6000, 0, 2000), 1000)
})

test('the last piece takes everything still out, so rounding never strands pennies', () => {
  // £10 paid, £3.33 of it from the wallet: refunded in three goes
  const first = walletShareOf(333, 0, 1000, 0, 333)
  const second = walletShareOf(333, first, 1000, 333, 333)
  const last = walletShareOf(333, first + second, 1000, 666, 334)
  assert.equal(first + second + last, 333)
  assert.equal(last, 333 - first - second)
})

test('never more than is still out, and nothing when nothing came from the wallet', () => {
  assert.equal(walletShareOf(1000, 1000, 2000, 1000, 500), 0)
  assert.equal(walletShareOf(1000, 900, 2000, 0, 1500), 100)
  assert.equal(walletShareOf(0, 0, 2000, 0, 2000), 0)
  assert.equal(walletShareOf(1000, 0, 2000, 0, 0), 0)
})

test('a cancellation of what is left returns the rest of the wallet part', () => {
  // £40 paid (£25 wallet); £10 refunded before (£6.25 back to the wallet); the rest cancelled
  assert.equal(walletShareOf(2500, 625, 4000, 1000, 3000), 1875)
})

// System review S6 (30 Dec): the card part keeps its own "left", so card + wallet never get back more than was paid
test('a lost dispute is card money: the refunds after it come from the wallet (£100 = £40 wallet + £60 card)', () => {
  // £60 dispute lost (given 60, wallet 0 back), then two £20 refunds: all wallet, never £8 then £32
  const first = walletShareOf(4000, 0, 10000, 6000, 2000)
  const second = walletShareOf(4000, first, 10000, 8000, 2000)
  assert.equal(first, 2000)
  assert.equal(second, 2000)
  // card 60 + wallet 40: £100 back on £100
  assert.equal(6000 + first + second, 10000)
})

test('never more than the amount, even as the last piece', () => {
  for (const [w, r, p, g, a] of [[4000, 0, 10000, 6000, 2000], [4000, 2000, 10000, 8000, 2000], [333, 222, 1000, 666, 334], [5000, 0, 5000, 4000, 1000]])
    assert.ok(walletShareOf(w, r, p, g, a) <= a, `${[w, r, p, g, a]}`)
})

test('without a dispute the share is unchanged: £100 (£40 wallet), £50 then £50', () => {
  const first = walletShareOf(4000, 0, 10000, 0, 5000)
  assert.equal(first, 2000)
  assert.equal(walletShareOf(4000, first, 10000, 5000, 5000), 2000)
})

test('the card all disputed, then the rest cancelled: all of it is wallet', () => {
  assert.equal(walletShareOf(4000, 0, 10000, 6000, 4000), 4000)
})

test('three refunds with rounding (R5): wallet 333 in all, card 667, each share no more than its refund', () => {
  let returned = 0
  let given = 0
  const shares = [333, 333, 334].map((a) => {
    const w = walletShareOf(333, returned, 1000, given, a)
    assert.ok(w <= a)
    returned += w
    given += a
    return w
  })
  assert.equal(shares.reduce((n, x) => n + x, 0), 333)
  assert.equal(1000 - 333, 667)
})

test('figures that cannot all be true (R5): the upper bound wins and it says it clamped', () => {
  // given 0 although 900 came back: the card "has" £10 left, so the lower bound (£5) passes the £1 still out
  assert.deepEqual(walletShare(1000, 900, 2000, 0, 1500), { pence: 100, clamped: true })
  assert.deepEqual(walletShare(3000, 0, 6000, 0, 2000), { pence: 1000, clamped: false })
})

// Launch fix #1: what a refund or cancellation tells our team to pay back, and where (recording it moves no money, plan M13)
const online = { online: true, charged: true, spent: true, walletPence: 2000, returnedPence: 0, paidPence: 10000, givenPence: 0 }

test('card + wallet (£100 paid, £20 from the wallet): a £50 refund is £40 in Stripe, £10 back to the wallet', () => {
  assert.deepEqual(howBackOf(online, 5000), { via: 'stripe', outside: 40, wallet: 10, outsidePence: 4000 })
})

test('… then cancelling the £50 left: £40 in Stripe and the wallet’s last £10', () => {
  assert.deepEqual(howBackOf({ ...online, returnedPence: 1000, givenPence: 5000 }, 5000), { via: 'stripe', outside: 40, wallet: 10, outsidePence: 4000 })
})

test('a card order with no wallet part: all of it in Stripe', () => {
  assert.deepEqual(howBackOf({ ...online, walletPence: 0, spent: false }, 3000), { via: 'stripe', outside: 30, wallet: 0, outsidePence: 3000 })
})

test('a staff booking: all of it by bank transfer, never the wallet', () => {
  assert.deepEqual(howBackOf({ online: false, charged: false, spent: false, walletPence: 0, returnedPence: 0, paidPence: 12000, givenPence: 0 }, 7000), { via: 'bank', outside: 70, wallet: 0, outsidePence: 7000 })
})

test('an online booking paid all from the wallet: nothing in Stripe, all back to the wallet', () => {
  assert.deepEqual(howBackOf({ online: true, charged: false, spent: true, walletPence: 10000, returnedPence: 0, paidPence: 10000, givenPence: 0 }, 10000), { via: 'none', outside: 0, wallet: 100, outsidePence: 0 })
})

test('a wallet part with no spend line (a guest, who has no wallet): nothing goes to a wallet', () => {
  assert.deepEqual(howBackOf({ ...online, spent: false }, 5000), { via: 'stripe', outside: 50, wallet: 0, outsidePence: 5000 })
})

test('rounding: £33.33 of a £99 order (£10 wallet) gives the wallet its rounded share, the card the rest, to the penny', () => {
  const b = howBackOf({ ...online, walletPence: 1000, paidPence: 9900 }, 3333)
  assert.deepEqual(b, { via: 'stripe', outside: 29.96, wallet: 3.37, outsidePence: 2996 })
  assert.equal(Math.round((b.outside + b.wallet) * 100), 3333)
})

test('a penny refund the wallet covers entirely: nothing for the card, so none, never Stripe for £0', () => {
  const b = howBackOf({ ...online, walletPence: 9900, paidPence: 10000 }, 1)
  assert.deepEqual(b, { via: 'none', outside: 0, wallet: 0.01, outsidePence: 0 })
})
