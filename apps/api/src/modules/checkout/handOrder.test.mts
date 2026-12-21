// An order taken by hand (handOrder.mts, M5-36 to M5-38), with no database: a payment link's deadline (across the clock changes and
// the UK day), and what a member who doesn't see the provider's money is sent. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { handQuoteInput, linkDeadline, ukMidnight, type HandQuote } from './handOrder.mjs'
import { quoteFor } from '../provider/newOrder.mjs'

const at = (iso: string) => new Date(iso)
const iso = (d: Date) => d.toISOString()

describe('ukMidnight: when a UK day starts', () => {
  it('summer (BST): 23:00 UTC the day before', () => assert.equal(iso(ukMidnight('2026-07-01')), '2026-06-30T23:00:00.000Z'))
  it('winter (GMT): midnight UTC', () => assert.equal(iso(ukMidnight('2026-12-01')), '2026-12-01T00:00:00.000Z'))
  it('the spring change day starts in GMT, the next in BST', () => {
    assert.equal(iso(ukMidnight('2027-03-28')), '2027-03-28T00:00:00.000Z')
    assert.equal(iso(ukMidnight('2027-03-29')), '2027-03-28T23:00:00.000Z')
  })
  it('the autumn change day starts in BST, the next in GMT', () => {
    assert.equal(iso(ukMidnight('2026-10-25')), '2026-10-24T23:00:00.000Z')
    assert.equal(iso(ukMidnight('2026-10-26')), '2026-10-26T00:00:00.000Z')
  })
})

describe('linkDeadline: 24 hours, never past 23:59:59 UK on the day before; 30 minutes the day before, on the day or under way', () => {
  const now = at('2026-12-21T10:00:00Z')
  it('self-paced, or no date: 24 hours', () => assert.equal(iso(linkDeadline(now, null)), '2026-12-22T10:00:00.000Z'))
  it('a date weeks away: 24 hours', () => assert.equal(iso(linkDeadline(now, '2027-01-10')), '2026-12-22T10:00:00.000Z'))
  it('two days before: 24 hours (inside the day before)', () => assert.equal(iso(linkDeadline(now, '2026-12-23')), '2026-12-22T10:00:00.000Z'))
  it('two days before, late at night: still the 24 hours, ending before midnight', () =>
    assert.equal(iso(linkDeadline(at('2026-12-21T23:59:00Z'), '2026-12-23')), '2026-12-22T23:59:00.000Z'))
  it('the day before: 30 minutes', () => assert.equal(iso(linkDeadline(now, '2026-12-22')), '2026-12-21T10:30:00.000Z'))
  it('on the day: 30 minutes', () => assert.equal(iso(linkDeadline(now, '2026-12-21')), '2026-12-21T10:30:00.000Z'))
  it('a date under way: 30 minutes', () => assert.equal(iso(linkDeadline(now, '2026-12-18')), '2026-12-21T10:30:00.000Z'))
  it('by the UK day, not UTC: 23:30 UTC in July is already the next UK day (the day before the course)', () =>
    assert.equal(iso(linkDeadline(at('2026-07-14T23:30:00Z'), '2026-07-16')), '2026-07-15T00:00:00.000Z'))
  it('across the spring change: 24 hours would pass midnight UK, so it ends at 23:59:59 BST on the day before', () =>
    // 27 March 23:30 GMT + 24 h = 29 March 00:30 BST: capped at 28 March 23:59:59 BST (22:59:59 UTC)
    assert.equal(iso(linkDeadline(at('2027-03-27T23:30:00Z'), '2027-03-29')), '2027-03-28T22:59:59.000Z'))
  it('across the autumn change: 24 hours stays inside the day before', () =>
    // 24 October 23:30 BST (22:30 UTC) + 24 h = 25 October 22:30 GMT, before its 23:59:59
    assert.equal(iso(linkDeadline(at('2026-10-24T22:30:00Z'), '2026-10-26')), '2026-10-25T22:30:00.000Z'))
})

describe('handQuoteInput: what the form may ask for', () => {
  it('a date or a self-paced course, never both and never neither', () => {
    assert.equal(handQuoteInput.safeParse({ method: 'free', lines: [{ cohortId: '7d0e3f5a-1111-4c3b-9a55-1c2d3e4f5a6b', quantity: 1 }] }).success, true)
    assert.equal(handQuoteInput.safeParse({ method: 'free', lines: [{ courseId: 3, quantity: 1 }] }).success, true)
    assert.equal(handQuoteInput.safeParse({ method: 'free', lines: [{ quantity: 1 }] }).success, false)
    assert.equal(handQuoteInput.safeParse({ method: 'free', lines: [{ courseId: 3, cohortId: '7d0e3f5a-1111-4c3b-9a55-1c2d3e4f5a6b', quantity: 1 }] }).success, false)
  })
  it('only free or a payment link (no card typed by anyone but the payer, no offline yet: C2)', () => {
    for (const method of ['card', 'offline', 'invoice', 'wallet']) assert.equal(handQuoteInput.safeParse({ method, lines: [{ courseId: 3, quantity: 1 }] }).success, false)
  })
  it('never a price: a price sent is dropped', () => {
    const r = handQuoteInput.parse({ method: 'payment_link', lines: [{ courseId: 3, quantity: 2, unitPence: 1 }] })
    assert.equal('unitPence' in r.lines[0], false)
  })
  it('at least one line, at most 20, 1 to 500 places', () => {
    assert.equal(handQuoteInput.safeParse({ method: 'free', lines: [] }).success, false)
    assert.equal(handQuoteInput.safeParse({ method: 'free', lines: Array.from({ length: 21 }, () => ({ courseId: 3, quantity: 1 })) }).success, false)
    assert.equal(handQuoteInput.safeParse({ method: 'free', lines: [{ courseId: 3, quantity: 0 }] }).success, false)
    assert.equal(handQuoteInput.safeParse({ method: 'free', lines: [{ courseId: 3, quantity: 501 }] }).success, false)
  })
})

describe('quoteFor: the provider’s money only for the roles that see it', () => {
  const line = { feePence: 450, commissionPence: 2178, earningPence: 12372, totalPence: 15000 } as unknown as HandQuote['lines'][number]
  const q = { method: 'payment_link', lines: [line], totalPence: 15000, feePence: 450, commissionPence: 2178, earningPence: 12372, vatPence: 0, ready: true, deadline: null, quick: false } as HandQuote
  it('finance roles: everything', () => assert.deepEqual(quoteFor(q, true), q))
  it('others: what the customer pays, nothing of the fees or the earning', () => {
    const o = quoteFor(q, false)
    assert.equal(o.totalPence, 15000)
    assert.deepEqual([o.feePence, o.commissionPence, o.earningPence], [0, 0, 0])
    assert.deepEqual([o.lines[0].feePence, o.lines[0].commissionPence, o.lines[0].earningPence, o.lines[0].totalPence], [0, 0, 0, 15000])
  })
})
