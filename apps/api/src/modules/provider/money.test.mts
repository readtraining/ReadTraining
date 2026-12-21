import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

import type { DueLine } from '../admin/payouts.mjs'
import { nextPayoutFigures } from './money.mjs'

// a line of what is due (the run's DUE): delivered, finishing inside the period, or later
const line = (o: Partial<DueLine>): DueLine => ({ id: 1, provider_id: 'p', provider_pence: 10000, kind: 'recorded', open_case: false, delivered: true, ref: 'RT-1', course_title: 'Course', refund_open: false, dispute_open: false, unrecorded: false, last_day: '2027-01-10', ...o })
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
