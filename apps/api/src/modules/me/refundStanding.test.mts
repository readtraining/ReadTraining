import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

import { refundStanding, type RefundFacts } from './refundStanding.mjs'

const TODAY = '2026-12-18'
const ME = 'user-1'
const base: RefundFacts = { status: 'paid', paid: 10000, given: 0, openRefunds: 0, openDisputes: 0, hasOpenRefund: false, hasOpenDispute: false, refusedBefore: false, lastDay: '2027-01-10', latest: null }
const latest = (over: Partial<NonNullable<RefundFacts['latest']>> = {}) => ({ status: 'requested', backVia: null, askedPence: 10000, amountPence: 10000, providerReply: null, requestedBy: ME, ...over })

describe('refundStanding: can they ask, and why not', () => {
  it('a paid booking with nothing open, before its last day: can ask for all of it', () => {
    const s = refundStanding(base, TODAY, ME)
    assert.equal(s.canAsk, true)
    assert.equal(s.why, null)
    assert.equal(s.leftPence, 10000)
    assert.equal(s.state, 'none')
  })
  it('on the last day itself: can ask; the day after: ended', () => {
    assert.equal(refundStanding({ ...base, lastDay: TODAY }, TODAY, ME).canAsk, true)
    assert.equal(refundStanding({ ...base, lastDay: '2026-12-17' }, TODAY, ME).why, 'ended')
  })
  it('no date set yet: can ask', () => assert.equal(refundStanding({ ...base, lastDay: null }, TODAY, ME).canAsk, true))
  it('refunded, cancelled or never paid: nothing left', () => {
    for (const status of ['refunded', 'cancelled', 'pending', 'failed']) assert.equal(refundStanding({ ...base, status }, TODAY, ME).why, 'nothing_left')
  })
  it('a free place (nothing paid): nothing left', () => assert.equal(refundStanding({ ...base, paid: 0 }, TODAY, ME).why, 'nothing_left'))
  it('a request open (requested or accepted): open', () => assert.equal(refundStanding({ ...base, hasOpenRefund: true, openRefunds: 10000 }, TODAY, ME).why, 'open'))
  it('a dispute open: disputed', () => assert.equal(refundStanding({ ...base, hasOpenDispute: true, openDisputes: 10000 }, TODAY, ME).why, 'disputed'))
  it('an earlier request refused: refused, even with money left', () => assert.equal(refundStanding({ ...base, refusedBefore: true }, TODAY, ME).why, 'refused'))
  it('after a part refund: can ask for what is left', () => {
    const s = refundStanding({ ...base, status: 'part_refunded', given: 2500 }, TODAY, ME)
    assert.equal(s.canAsk, true)
    assert.equal(s.leftPence, 7500)
  })
  it('the checks come in requestRefund’s order: open wins over ended', () => assert.equal(refundStanding({ ...base, hasOpenRefund: true, lastDay: '2026-01-01' }, TODAY, ME).why, 'open'))
})

describe('refundStanding: where their latest request stands', () => {
  it('requested by them: can withdraw; by someone else: can’t', () => {
    assert.equal(refundStanding({ ...base, latest: latest() }, TODAY, ME).canWithdraw, true)
    assert.equal(refundStanding({ ...base, latest: latest({ requestedBy: 'someone-else' }) }, TODAY, ME).canWithdraw, false)
    assert.equal(refundStanding({ ...base, latest: latest() }, TODAY, null).canWithdraw, false)
  })
  it('accepted: no withdraw', () => assert.equal(refundStanding({ ...base, latest: latest({ status: 'accepted' }) }, TODAY, ME).canWithdraw, false))
  it('approved with no back_via (settled by hand before automatic refunds): recorded', () => assert.equal(refundStanding({ ...base, latest: latest({ status: 'approved', backVia: null }) }, TODAY, ME).state, 'recorded'))
  it('approved with a back_via: approved (being refunded)', () => assert.equal(refundStanding({ ...base, latest: latest({ status: 'approved', backVia: 'stripe' }) }, TODAY, ME).state, 'approved'))
  it('rejected: the provider’s reply shown', () => assert.equal(refundStanding({ ...base, latest: latest({ status: 'rejected', providerReply: 'Outside our terms' }) }, TODAY, ME).providerReply, 'Outside our terms'))
  // OR-10 (21 Dec): the form says the customer sees the reply, so it shows on a full accept too
  it('accepted in part or in full: the reply shown; none given: none', () => {
    assert.equal(refundStanding({ ...base, latest: latest({ status: 'accepted', amountPence: 5000, providerReply: 'Half, as our terms say' }) }, TODAY, ME).providerReply, 'Half, as our terms say')
    assert.equal(refundStanding({ ...base, latest: latest({ status: 'accepted', providerReply: 'Fine' }) }, TODAY, ME).providerReply, 'Fine')
    assert.equal(refundStanding({ ...base, latest: latest({ status: 'accepted', providerReply: null }) }, TODAY, ME).providerReply, null)
  })
  it('settled by a lost dispute: the dispute words (P3F-1)', () => assert.equal(refundStanding({ ...base, latest: latest({ status: 'refunded', backVia: 'stripe', byDispute: true }) }, TODAY, ME).done, 'dispute'))
  it('each status passes through as its state', () => {
    for (const status of ['requested', 'accepted', 'rejected', 'declined', 'refunded', 'failed', 'withdrawn']) assert.equal(refundStanding({ ...base, latest: latest({ status }) }, TODAY, ME).state, status)
  })
})
