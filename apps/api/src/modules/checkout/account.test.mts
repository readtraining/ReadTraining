// Booking without signing in (account.mts, M4-55), with no database: the email a booking's page may show. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { maskEmail } from './account.mjs'

describe('maskEmail: enough to recognise the address, not to read it (the page opens for anyone with its link)', () => {
  it('keeps the first two letters and the domain', () => assert.equal(maskEmail('jane.smith@example.com'), 'ja***@example.com'))
  it('a one-letter name keeps that letter', () => assert.equal(maskEmail('j@example.com'), 'j***@example.com'))
})
