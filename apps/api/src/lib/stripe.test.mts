// Which Stripe the API runs on (lib/stripe.mts stripeSetup), from the key's prefix and whether this is the live site: no network,
// no real keys (made-up strings with the right prefixes). `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { stripeSetup } from './stripe.mjs'

const LIVE_ONLY_ON_LIVE = 'A live Stripe key is only used on the live site, so this copy can’t take real payments. Use a test key here.'
const LIVE_NEEDS_LIVE = 'The live site needs a live Stripe key; a test key would take pretend payments.'
const NOT_SECRET = 'STRIPE_SECRET_KEY must be a secret key (sk_…) or a restricted key (rk_…), not the publishable key.'

describe('stripeSetup: test and live money kept apart', () => {
  it('no key: off, and nothing wrong', () => {
    assert.deepEqual(stripeSetup('', false), { mode: 'off', problem: null })
    assert.deepEqual(stripeSetup('', true), { mode: 'off', problem: null })
  })
  it('a test key off the live site: test mode', () => {
    assert.deepEqual(stripeSetup('sk_test_abc123', false), { mode: 'test', problem: null })
  })
  it('a restricted test key off the live site: test mode', () => {
    assert.deepEqual(stripeSetup('rk_test_abc123', false), { mode: 'test', problem: null })
  })
  it('a live key on the live site: live mode (secret or restricted)', () => {
    assert.deepEqual(stripeSetup('sk_live_abc123', true), { mode: 'live', problem: null })
    assert.deepEqual(stripeSetup('rk_live_abc123', true), { mode: 'live', problem: null })
  })
  it('a live key anywhere but the live site: off, saying why', () => {
    assert.deepEqual(stripeSetup('sk_live_abc123', false), { mode: 'off', problem: LIVE_ONLY_ON_LIVE })
    assert.deepEqual(stripeSetup('rk_live_abc123', false), { mode: 'off', problem: LIVE_ONLY_ON_LIVE })
  })
  it('a test key on the live site: off, saying why', () => {
    assert.deepEqual(stripeSetup('sk_test_abc123', true), { mode: 'off', problem: LIVE_NEEDS_LIVE })
    assert.deepEqual(stripeSetup('rk_test_abc123', true), { mode: 'off', problem: LIVE_NEEDS_LIVE })
  })
  it('the publishable key in its place: off, test or live, on or off the live site', () => {
    assert.deepEqual(stripeSetup('pk_test_abc123', false), { mode: 'off', problem: NOT_SECRET })
    assert.deepEqual(stripeSetup('pk_live_abc123', true), { mode: 'off', problem: NOT_SECRET })
  })
  it('anything else that isn’t a secret or restricted key: off', () => {
    for (const key of ['whsec_abc123', 'sk_abc123', 'sk_test', 'SK_TEST_abc123', 'abc123']) {
      assert.deepEqual(stripeSetup(key, false), { mode: 'off', problem: NOT_SECRET }, key)
    }
  })
})
