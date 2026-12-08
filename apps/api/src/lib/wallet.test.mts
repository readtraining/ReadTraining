import assert from 'node:assert/strict'
import { test } from 'node:test'

import { walletShareOf } from './wallet.mjs'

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
