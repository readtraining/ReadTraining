import assert from 'node:assert/strict'
import { test } from 'node:test'

import { payable, stateOf } from './payouts.mjs'

// a v2 account as Stripe sends it, with just what the payout state reads
const account = (status: string, resolutions: string[] = [], entries = 0) =>
  ({
    id: 'acct_test',
    configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { status, status_details: resolutions.map((resolution) => ({ code: 'x', resolution })) } } } } },
    requirements: { entries: Array.from({ length: entries }, () => ({})) },
  }) as never

test('a new account waiting on its owner is "incomplete", never "paused"', () => {
  assert.equal(stateOf(account('restricted', ['provide_info'], 13)), 'incomplete')
  assert.equal(stateOf(account('pending', [], 2)), 'incomplete')
})

test('details given, Stripe still checking: "checking"', () => {
  assert.equal(stateOf(account('pending')), 'checking')
  assert.equal(stateOf(account('restricted', ['contact_stripe'])), 'checking')
})

test('transfers active: ready to be paid, and only then', () => {
  assert.equal(stateOf(account('active')), 'enabled')
  assert.equal(payable(account('active')), true)
  for (const s of ['pending', 'restricted', 'rejected', 'unsupported']) assert.equal(payable(account(s)), false, s)
})

test('turned down by Stripe: "restricted"', () => {
  assert.equal(stateOf(account('rejected')), 'restricted')
})

test('an account with no recipient configuration is not payable', () => {
  assert.equal(payable({ id: 'acct_x' } as never), false)
  assert.equal(stateOf({ id: 'acct_x' } as never), 'checking')
})
