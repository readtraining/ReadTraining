import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

import { answerByOf, overdueApprovedBy, overdueAskedBy, ourDecision, sendByOf, tabOf } from './refundDecision.mjs'

const NONE = new Set<string>()
const XMAS = new Set(['2026-12-25', '2026-12-28'])
const ok = { providerSuspended: false, dateCancelled: false }
const learner = (status: string, askedDay = '2026-12-14') => ({ status, askedBy: 'learner', kind: 'refund', askedDay })

describe('ourDecision: what our team may do with a refund (section 3 of the M5-15 plan)', () => {
  it('our own refund, asked for: approve or decline', () => assert.equal(ourDecision({ status: 'requested', askedBy: 'staff', kind: 'refund', askedDay: '2026-12-14' }, '2026-12-14', NONE, ok).may, 'ours'))
  it("the system's refund, asked for: the same as ours", () => assert.equal(ourDecision({ status: 'requested', askedBy: 'system', kind: 'refund', askedDay: '2026-12-14' }, '2026-12-14', NONE, ok).may, 'ours'))
  it('our own refund once decided: final', () => {
    for (const s of ['approved', 'declined', 'refunded', 'failed']) assert.equal(ourDecision({ status: s, askedBy: 'staff', kind: 'refund', askedDay: '2026-12-14' }, '2026-12-14', NONE, ok).may, 'final', s)
  })
  it('a cancellation: final', () => assert.equal(ourDecision({ status: 'approved', askedBy: 'staff', kind: 'cancel', askedDay: '2026-12-14' }, '2026-12-14', NONE, ok).may, 'final'))
  it('a learner request the provider accepted: approve its amount or decline', () => assert.equal(ourDecision(learner('accepted'), '2026-12-14', NONE, ok).may, 'accepted'))
  it('a learner request within its 3 working days: wait, with the answer-by day', () => {
    // asked Monday 14 Dec: answer by Thursday 17 Dec; still waiting on the 17th itself
    assert.deepEqual(ourDecision(learner('requested'), '2026-12-17', NONE, ok), { may: 'wait', answerBy: '2026-12-17', why: null })
  })
  it('the day after its answer-by day: decide instead of the provider (overdue)', () => {
    assert.deepEqual(ourDecision(learner('requested'), '2026-12-18', NONE, ok), { may: 'instead', answerBy: '2026-12-17', why: 'overdue' })
  })
  it('a Friday request is due the next Wednesday, so overdue on Thursday', () => {
    assert.equal(ourDecision(learner('requested', '2026-12-11'), '2026-12-16', NONE, ok).may, 'wait')
    assert.equal(ourDecision(learner('requested', '2026-12-11'), '2026-12-17', NONE, ok).may, 'instead')
  })
  it('bank holidays do not count: asked 24 Dec is due 31 Dec', () => {
    assert.equal(ourDecision(learner('requested', '2026-12-24'), '2026-12-31', XMAS, ok).may, 'wait')
    assert.equal(ourDecision(learner('requested', '2026-12-24'), '2027-01-01', XMAS, ok).why, 'overdue')
  })
  it('the provider suspended: decide instead at once', () => assert.deepEqual(ourDecision(learner('requested'), '2026-12-14', NONE, { providerSuspended: true, dateCancelled: false }).why, 'suspended'))
  it('the date cancelled: decide instead at once', () => assert.deepEqual(ourDecision(learner('requested'), '2026-12-14', NONE, { providerSuspended: false, dateCancelled: true }).why, 'cancelled'))
  it('a learner request answered, withdrawn or done: final', () => {
    for (const s of ['rejected', 'withdrawn', 'declined', 'approved', 'refunded', 'failed']) assert.equal(ourDecision(learner(s), '2026-12-30', NONE, ok).may, 'final', s)
  })
})

describe('overdueAskedBy: the lists read "overdue" the same way as ourDecision', () => {
  it('agrees with answerByOf for every asked day over two months, with and without bank holidays', () => {
    for (const holidays of [NONE, XMAS]) {
      for (let t = 0; t < 60; t++) {
        const today = new Date(Date.UTC(2026, 10, 20 + t)).toISOString().slice(0, 10)
        const cut = overdueAskedBy(today, holidays)
        for (let a = -20; a <= 0; a++) {
          const asked = new Date(Date.parse(`${today}T00:00:00Z`) + a * 86400000).toISOString().slice(0, 10)
          assert.equal(asked <= cut, answerByOf(asked, holidays) < today, `today ${today}, asked ${asked}`)
        }
      }
    }
  })
})

describe('sendByOf: a bank refund is sent within 5 working days of its approval', () => {
  it('approved Monday 14 Dec: send by Monday 21 Dec, overdue from Tuesday 22 Dec', () => {
    assert.equal(sendByOf('2026-12-14', NONE), '2026-12-21')
    assert.ok(!('2026-12-14' <= overdueApprovedBy('2026-12-21', NONE)))
    assert.ok('2026-12-14' <= overdueApprovedBy('2026-12-22', NONE))
  })
  it('approved the Thursday before Christmas: the bank holidays and the weekend do not count', () => {
    // 24 Dec (Thu): 29, 30, 31 Dec, 1 Jan (no holiday list for 2027 here), 4 Jan
    assert.equal(sendByOf('2026-12-24', XMAS), '2027-01-04')
    assert.ok(!('2026-12-24' <= overdueApprovedBy('2027-01-04', XMAS)))
    assert.ok('2026-12-24' <= overdueApprovedBy('2027-01-05', XMAS))
  })
  it('the lists\' cut agrees with sendByOf for every approved day over two months, with and without bank holidays', () => {
    for (const holidays of [NONE, XMAS]) {
      for (let t = 0; t < 60; t++) {
        const today = new Date(Date.UTC(2026, 10, 20 + t)).toISOString().slice(0, 10)
        const cut = overdueApprovedBy(today, holidays)
        for (let a = -25; a <= 0; a++) {
          const approved = new Date(Date.parse(`${today}T00:00:00Z`) + a * 86400000).toISOString().slice(0, 10)
          assert.equal(approved <= cut, sendByOf(approved, holidays) < today, `today ${today}, approved ${approved}`)
        }
      }
    }
  })
})

describe('tabOf: where a refund sits on Admin › Refunds', () => {
  const d = (may: string) => ({ may, answerBy: null, why: null }) as never
  it('to decide: ours, accepted, instead', () => { for (const m of ['ours', 'accepted', 'instead']) assert.equal(tabOf({ status: 'requested', backVia: null }, d(m)), 'decide') })
  it('with the provider: wait', () => assert.equal(tabOf({ status: 'requested', backVia: null }, d('wait')), 'provider'))
  it('being refunded: approved with its way back saved', () => {
    assert.equal(tabOf({ status: 'approved', backVia: 'stripe' }, d('final')), 'refunding')
    assert.equal(tabOf({ status: 'approved', backVia: 'bank' }, d('final')), 'refunding')
  })
  it('approved before refunds were automatic (no way back saved): done (R1)', () => assert.equal(tabOf({ status: 'approved', backVia: null }, d('final')), 'done'))
  it('failed', () => assert.equal(tabOf({ status: 'failed', backVia: 'stripe' }, d('final')), 'failed'))
  it('done: refunded, declined, rejected, withdrawn', () => { for (const s of ['refunded', 'declined', 'rejected', 'withdrawn']) assert.equal(tabOf({ status: s, backVia: null }, d('final')), 'done', s) })
})
