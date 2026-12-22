// The 24-month wipe of an enquiry's personal details (retention.mts), with no database: what it clears and what it keeps.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { isWiped, KEPT_COLUMNS, wipedValues } from './retention.mjs'

describe('wipedValues: an enquiry untouched for 24 months', () => {
  const v = wipedValues('EQ-2026-123456')
  it('clears every personal detail', () => {
    assert.deepEqual(Object.keys(v).sort(), ['company', 'email', 'location', 'message', 'name', 'note', 'phone', 'preferred_dates'])
    for (const k of ['phone', 'company', 'location', 'preferred_dates', 'message', 'note'] as const) assert.equal(v[k], null, k)
  })
  it('keeps the name and email filled in and lower case (the database checks), in a form marking it wiped', () => {
    assert.equal(v.name, 'Removed')
    assert.equal(v.email, 'removed+eq-2026-123456@invalid.invalid')
    assert.equal(v.email, v.email.toLowerCase())
    assert.ok(isWiped(v.email))
    assert.ok(!isWiped('jane@example.com'))
  })
  it('never touches what the counts need', () => {
    for (const k of KEPT_COLUMNS) assert.ok(!(k in v), k)
  })
})
