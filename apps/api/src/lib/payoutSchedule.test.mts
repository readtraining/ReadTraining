import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { lastMonthEnd, nextPayoutDay, payoutPeriodEnd } from './payoutSchedule.mjs'
import { addWorkingDays, workingDay } from './workingDays.mjs'

describe('payout schedule (plan M10: the 28th, for the month before)', () => {
  it('a run pays up to the last day of the month before', () => {
    assert.equal(lastMonthEnd('2027-04-28'), '2027-03-31')
    assert.equal(lastMonthEnd('2027-01-05'), '2026-12-31')
    assert.equal(lastMonthEnd('2028-03-28'), '2028-02-29') // a leap year
  })

  it('a payout day on a weekend or bank holiday moves to the next working day', () => {
    assert.equal(workingDay('2027-04-28', new Set()), '2027-04-28') // a Wednesday
    assert.equal(workingDay('2027-02-27', new Set()), '2027-03-01') // Saturday → Monday
    // 28 Dec 2026 is the substitute Boxing Day bank holiday (a Monday)
    assert.equal(workingDay('2026-12-28', new Set(['2026-12-28'])), '2026-12-29')
  })

  it('the next payout day is this month’s until it has passed, then next month’s', () => {
    assert.equal(nextPayoutDay('2027-04-10', 28, new Set()), '2027-04-28')
    assert.equal(nextPayoutDay('2027-04-28', 28, new Set()), '2027-04-28')
    assert.equal(nextPayoutDay('2027-04-29', 28, new Set()), '2027-05-28')
    assert.equal(nextPayoutDay('2026-12-10', 28, new Set(['2026-12-28'])), '2026-12-29')
    // last month's payout day moved into this month: 28 Feb 2026 is a Saturday, paid Monday 2 March (QA B2-3)
    assert.equal(nextPayoutDay('2026-03-01', 28, new Set()), '2026-03-02')
    assert.equal(nextPayoutDay('2026-03-02', 28, new Set()), '2026-03-02')
    assert.equal(nextPayoutDay('2026-03-03', 28, new Set()), '2026-03-30') // 28 Mar 2026 is a Saturday too
  })

  it('a run pays the month before its payout day’s month, also when that day moved into the next month', () => {
    assert.equal(payoutPeriodEnd('2026-12-10', 28, new Set(['2026-12-28'])), '2026-11-30')
    assert.equal(payoutPeriodEnd('2026-12-29', 28, new Set(['2026-12-28'])), '2026-11-30')
    // 28 Feb 2026 (a Saturday) is paid on 2 March: that run is January's courses, not February's
    assert.equal(payoutPeriodEnd('2026-03-01', 28, new Set()), '2026-01-31')
    assert.equal(payoutPeriodEnd('2026-03-02', 28, new Set()), '2026-01-31')
    assert.equal(payoutPeriodEnd('2026-03-03', 28, new Set()), '2026-02-28')
  })
})

describe('addWorkingDays: the 3 working days a provider has to answer a refund request', () => {
  it('a Monday plus 3: Thursday', () => assert.equal(addWorkingDays('2027-04-26', 3, new Set()), '2027-04-29'))
  it('a Friday plus 3: the next Wednesday (the weekend skipped)', () => assert.equal(addWorkingDays('2027-04-30', 3, new Set()), '2027-05-05'))
  it('a Saturday plus 3: the next Wednesday (the day itself never counts)', () => assert.equal(addWorkingDays('2027-05-01', 3, new Set()), '2027-05-05'))
  it('over Christmas: 25, 26 and 28 December skipped as bank holidays', () =>
    assert.equal(addWorkingDays('2026-12-24', 3, new Set(['2026-12-25', '2026-12-28'])), '2026-12-31'))
  it('0 working days: the same day', () => assert.equal(addWorkingDays('2027-04-26', 0, new Set()), '2027-04-26'))
})
