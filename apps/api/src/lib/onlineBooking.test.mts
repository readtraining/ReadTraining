// Whether a copy takes online bookings (onlineBooking.mts, M4-27). `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { onlineBooking } from './onlineBooking.mjs'

const withEnv = (env: Record<string, string | undefined>, f: () => void) => {
  const before = { ONLINE_BOOKING: process.env.ONLINE_BOOKING, VERCEL_ENV: process.env.VERCEL_ENV }
  for (const [k, v] of Object.entries(env)) (v === undefined ? delete process.env[k] : (process.env[k] = v))
  try { f() } finally { for (const [k, v] of Object.entries(before)) (v === undefined ? delete process.env[k] : (process.env[k] = v)) }
}

describe('onlineBooking: on for development and Preview, off on the live site until launch', () => {
  it('development (no VERCEL_ENV) and Preview: on', () => {
    withEnv({ ONLINE_BOOKING: undefined, VERCEL_ENV: undefined }, () => assert.equal(onlineBooking(), true))
    withEnv({ ONLINE_BOOKING: undefined, VERCEL_ENV: 'preview' }, () => assert.equal(onlineBooking(), true))
  })
  it('the live site: off', () => withEnv({ ONLINE_BOOKING: undefined, VERCEL_ENV: 'production' }, () => assert.equal(onlineBooking(), false)))
  it('ONLINE_BOOKING overrides it either way (on at launch, M4-48)', () => {
    withEnv({ ONLINE_BOOKING: 'on', VERCEL_ENV: 'production' }, () => assert.equal(onlineBooking(), true))
    withEnv({ ONLINE_BOOKING: 'off', VERCEL_ENV: 'preview' }, () => assert.equal(onlineBooking(), false))
  })
})
