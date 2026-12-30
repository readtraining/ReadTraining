import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

import type { DueLine } from '../admin/payouts.mjs'
import { nextPayoutFigures } from './money.mjs'

// a line of what is due (the run's DUE): delivered, finishing inside the period, or later
const line = (o: Partial<DueLine>): DueLine => ({ id: 1, provider_id: 'p', provider_pence: 10000, kind: 'recorded', open_case: false, delivered: true, ref: 'RT-1', course_title: 'Course', refund_open: false, dispute_open: false, unrecorded: false, last_day: '2027-01-10', later_day: null, ...o })
const base = { day: '2027-03-01', periodEnd: '2027-01-31', suspended: false, account: 'ready' as const, everything: [], unsent: [] }

describe('nextPayoutFigures: the next payout, for a chosen day (29 Jan 2027, payout day 28 → paid 1 Mar, up to 31 Jan)', () => {
  it('L2: a course finishing inside the period (30 Jan, after today) counts, under "in this payout once it has run"', () => {
    const f = nextPayoutFigures({ ...base, due: { transfer: { payable: 0 }, recorded: { payable: 0 } }, lines: [line({ delivered: false, last_day: '2027-01-30' })] })
    assert.equal(f.willBePaidPence, 10000)
    assert.equal(f.finishing.length, 1)
    assert.equal(f.later.length, 0)
  })
  it('L2: one finishing after the period (5 Feb) or undated waits in a later payout, not counted', () => {
    const f = nextPayoutFigures({ ...base, due: { transfer: { payable: 0 }, recorded: { payable: 0 } }, lines: [line({ delivered: false, last_day: '2027-02-05' }), line({ id: 2, ref: 'RT-2', delivered: false, last_day: null })] })
    assert.equal(f.willBePaidPence, 0)
    assert.equal(f.later.length, 2)
  })
  it('bug 5: a minus on one kind nets against a finishing course on the other, as the run does (−£5 transfer, +£100 recorded → £95)', () => {
    const f = nextPayoutFigures({ ...base, due: { transfer: { payable: -500 }, recorded: { payable: 0 } }, lines: [line({ delivered: false, last_day: '2027-01-30' })] })
    assert.equal(f.willBePaidPence, 9500)
    assert.equal(f.carriedPence, 0)
  })
  it('bug 4: an open case on a course finishing inside the period is held, never in no list', () => {
    const f = nextPayoutFigures({ ...base, due: { transfer: { payable: 0 }, recorded: { payable: 0 } }, lines: [line({ delivered: false, last_day: '2027-01-30', open_case: true, refund_open: true })] })
    assert.equal(f.held.length, 1)
    assert.equal(f.held[0].reason, 'refund_request')
    assert.equal(f.willBePaidPence, 0)
  })
  it('L4: a transfer while the payout account isn’t ready: held apart, not in will be paid', () => {
    const f = nextPayoutFigures({ ...base, account: 'started', due: { transfer: { payable: 5000 }, recorded: { payable: 2000 } }, lines: [] })
    assert.equal(f.willBePaidPence, 2000)
    assert.equal(f.accountHeldPence, 5000)
    assert.equal(f.accountNeeded, true)
  })
})

// System review S1 and the architect's R3/R6 (30 Dec): money given back after the period end holds the whole booking, delivered or
// not; it is paid together with that in the next payout, and shown as held back with the day, never "not delivered yet"
describe('nextPayoutFigures: a booking changed after the period end (S1)', () => {
  // RT-2026-318785's shape: delivered by the period end (31 Oct), sold +£118.38, refunded in full on 19 Dec (−£129.17); due() leaves
  // the sale out of payable, so its due is 0
  const sale = line({ id: 82, ref: 'RT-2026-318785', provider_pence: 11838, delivered: true, last_day: '2026-10-31', later_day: '2026-12-19' })
  const refund = line({ id: 979, ref: 'RT-2026-318785', provider_pence: -12917, delivered: true, last_day: '2026-10-31' })
  const at = { ...base, day: '2026-12-28', periodEnd: '2026-11-30', due: { transfer: { payable: 0 }, recorded: { payable: 0 } } }
  it('held back with its day, netted with the refund dated after it; not paid, not later', () => {
    const f = nextPayoutFigures({ ...at, lines: [sale], everything: [sale, refund] })
    assert.equal(f.willBePaidPence, 0)
    assert.deepEqual(f.held, [{ ref: 'RT-2026-318785', course: 'Course', reason: 'changed', pence: -1079, day: '2026-12-19' }])
    assert.equal(f.later.length, 0)
    assert.equal(f.finishing.length, 0)
  })
  it('a course finishing inside the period but changed after it: held, never "finishing"', () => {
    const f = nextPayoutFigures({ ...at, lines: [line({ delivered: false, last_day: '2026-11-29', later_day: '2026-12-05' })] })
    assert.equal(f.finishing.length, 0)
    assert.equal(f.held[0]?.reason, 'changed')
    assert.equal(f.willBePaidPence, 0)
  })
  it('an open refund request on it keeps its own reason', () => {
    const f = nextPayoutFigures({ ...at, lines: [line({ later_day: '2026-12-05', open_case: true, refund_open: true })] })
    assert.equal(f.held[0]?.reason, 'refund_request')
  })
  it('another booking with nothing after the period end is untouched', () => {
    const f = nextPayoutFigures({ ...at, due: { transfer: { payable: 0 }, recorded: { payable: 10000 } }, lines: [line({ id: 5, ref: 'RT-5' })] })
    assert.equal(f.willBePaidPence, 10000)
    assert.equal(f.held.length, 0)
  })
})
