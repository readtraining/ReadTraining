import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

import { DISPUTE_MONEY_WORDS, REFUND_ON_HOLD, disputeMoneyOf } from './disputeMoney.mjs'
import { subtractWorkingDays } from './workingDays.mjs'

const f = (o: Partial<Parameters<typeof disputeMoneyOf>[0]>) => ({ status: 'open', amountPence: 5000, paidOut: false, refundOnHold: false, ...o })

describe('disputeMoneyOf: what a dispute means for the provider’s money (M5-20, one rule for the emails, the list and the history)', () => {
  it('a £0 row: already refunded, whatever its status', () => { for (const status of ['open', 'won', 'lost']) assert.equal(disputeMoneyOf(f({ status, amountPence: 0 })).key, 'refunded') })
  it('open, not paid out: held', () => assert.equal(disputeMoneyOf(f({})).key, 'held'))
  it('open, paid out: at risk; the list names the provider’s share, the email never an amount', () => {
    const m = disputeMoneyOf(f({ paidOut: true, atStakePence: 3545 }))
    assert.equal(m.key, 'at_risk')
    assert.match(m.listWords, /£35\.45 comes off your next payout/)
    assert.doesNotMatch(m.words, /£/)
  })
  it('won: stands', () => assert.equal(disputeMoneyOf(f({ status: 'won', paidOut: true })).key, 'won'))
  it('lost, not paid out: won’t be paid', () => assert.equal(disputeMoneyOf(f({ status: 'lost' })).key, 'lost_unpaid'))
  it('lost, paid out: comes off the next payout, with its amount in the list', () => {
    const m = disputeMoneyOf(f({ status: 'lost', paidOut: true, atStakePence: 4000 }))
    assert.equal(m.key, 'lost_paid')
    assert.equal(m.listWords, '£40.00 comes off your next payout.')
  })
  it('a refund waiting on it: said while open, never once closed', () => {
    assert.ok(disputeMoneyOf(f({ refundOnHold: true })).words.endsWith(REFUND_ON_HOLD))
    assert.equal(disputeMoneyOf(f({ status: 'lost', refundOnHold: true })).refundOnHold, false)
  })
  it('no amount in any email words', () => { for (const w of Object.values(DISPUTE_MONEY_WORDS)) assert.doesNotMatch(w, /£|\{amount\}/) })
})

describe('subtractWorkingDays: our evidence date, 2 working days before the bank’s (M5-20)', () => {
  const H = new Set(['2026-12-25', '2026-12-28', '2027-01-01', '2027-03-26', '2027-03-29'])
  it('across a weekend: Monday less 2 is the Thursday before', () => assert.equal(subtractWorkingDays('2027-01-11', 2, H), '2027-01-07'))
  it('across Christmas: Tuesday 29 Dec less 2 is Wednesday 23 Dec (25, 28 and the weekend skipped)', () => assert.equal(subtractWorkingDays('2026-12-29', 2, H), '2026-12-23'))
  it('across Easter: Tuesday 30 Mar 2027 less 2 is Wednesday 24 Mar (Good Friday and Easter Monday skipped)', () => assert.equal(subtractWorkingDays('2027-03-30', 2, H), '2027-03-24'))
  it('midweek: Thursday less 2 is Tuesday', () => assert.equal(subtractWorkingDays('2027-01-14', 2, H), '2027-01-12'))
  it('0 days: the day itself', () => assert.equal(subtractWorkingDays('2027-01-14', 0, H), '2027-01-14'))
})
