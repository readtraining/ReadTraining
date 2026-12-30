import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { ACTIVITY_ACTIONS, activityLine } from './subjectData.mjs'

// A subject access report's activity lines (decided 15 Dec 2026): every action it can show has its own plain words, never a code
describe('subject access report: activity in plain words', () => {
  const all = [...ACTIVITY_ACTIONS.own, ...ACTIVITY_ACTIONS.aboutAccount, ...ACTIVITY_ACTIONS.aboutBooking]
  it('every action the report can show has its own words (never the catch-all line)', () => {
    for (const action of all) {
      const line = activityLine(action, {}, 'admin', 'BK-2026-000001')
      assert.ok(line, action)
      assert.doesNotMatch(line!, /made a change about your account/, action)
    }
  })
  it('no line shows an internal code, an id or a raw field', () => {
    for (const action of all) {
      const line = activityLine(action, { pounds: '20.00', reason: 'Wrong date', note: 'Sorry', level: 2, to: 'tutor', startsOn: '2027-04-07', method: 'invoice', provider: 'google' }, 'admin', 'RT-2026-000001')!
      assert.doesNotMatch(line, /\b[a-z]+[._][a-z_]+\b/, `${action}: ${line}`)
      assert.doesNotMatch(line, /undefined|null|\[object/, `${action}: ${line}`)
    }
  })
  it('amounts in pounds, our team’s words quoted, the booking reference named', () => {
    assert.equal(activityLine('admin.wallet_credited', { pounds: '20.00', note: 'Sorry about the cancelled date' }, 'admin', null), 'Our team added £20.00 to your wallet: “Sorry about the cancelled date”')
    assert.equal(activityLine('admin.account_blocked', { reason: 'Payment fraud check' }, 'admin', null), 'Our team blocked your account: “Payment fraud check”')
    assert.equal(activityLine('admin.order_booked', { pounds: '250.00', method: 'invoice' }, 'admin', 'RT-2026-000001'), 'Our team booked RT-2026-000001 for you (£250.00, invoice)')
    assert.equal(activityLine('auth.signup', { provider: 'google' }, '', null), 'You created your account with Google')
    assert.equal(activityLine('admin.order_date_set', { startsOn: '2027-04-07' }, 'admin', 'RT-2026-000001'), 'Our team set the date of booking RT-2026-000001: it starts on 7 April 2027')
    assert.equal(activityLine('auth.signup', { provider: 'email' }, '', null), 'You created your account')
  })
  it('the lists hold no action that is about other people', () => {
    for (const action of all) assert.doesNotMatch(action, /^(course|cohort|plan|venue|addon|access)\.|joining_instructions|provider_booking|admins_told/, action)
  })
})
