// The checkout's own rules (M4-26, start.mts), with no database: what Pay may send (the buyer, the company, the learners), one
// learner per place with no email twice on a date, and how each course is labelled by what was paid for it. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { checkLearners, lineMethod, startInput } from './start.mjs'

const KEY = '0b9f1d6e-3c1a-4f0e-9a51-2b8c7d6e5f40'
const DATE = '9c157af2-bb83-4f67-859d-0cfa7e4e0a4c'
const buyer = { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', phone: '07700 900123', street: '1 Test Street', city: 'London', postcode: 'SW1A 1AA' }
const learner = (line: number, email: string) => ({ line, firstName: 'Learner', lastName: 'One', email, phone: '07700 900456' })
const valid = (over: Record<string, unknown> = {}) => ({ key: KEY, lines: [{ cohortId: DATE, quantity: 1 }], coupon: null, seenTotalPence: 9900, buyer, learners: [learner(0, 'l1@example.com')], ...over })
const message = (over: Record<string, unknown>) => {
  const r = startInput.safeParse(valid(over))
  return r.success ? null : r.error.issues.map((i) => i.message).join(' | ')
}

describe('startInput: what Pay may send', () => {
  it('a complete booking is accepted; the wallet is off unless asked for', () => {
    const r = startInput.parse(valid())
    assert.equal(r.useWallet, false)
  })
  it('the buyer’s email is trimmed and kept in small letters', () => {
    assert.equal(startInput.parse(valid({ buyer: { ...buyer, email: '  Ada@Example.COM ' } })).buyer.email, 'ada@example.com')
  })
  it('a postcode must be a real UK one', () => {
    assert.match(message({ buyer: { ...buyer, postcode: '12345' } }) ?? '', /real postcode/)
    assert.equal(message({ buyer: { ...buyer, postcode: 'sw1a1aa' } }), null)
  })
  it('extra spaces in a postcode are fine: kept as one space, in capitals (QA 26-3)', () => {
    assert.equal(startInput.parse(valid({ buyer: { ...buyer, postcode: ' sw1a    1aa ' } })).buyer.postcode, 'SW1A 1AA')
  })
  it('a phone number needs at least 10 digits', () => {
    assert.match(message({ buyer: { ...buyer, phone: '0770 9' } }) ?? '', /phone number/)
  })
  it('the company: only the four sizes, with a name and a role', () => {
    assert.equal(message({ company: { name: 'Acme', role: 'Manager', size: '10-49' } }), null)
    assert.ok(message({ company: { name: 'Acme', role: 'Manager', size: '11-20' } }))
    assert.match(message({ company: { name: '', role: 'Manager', size: '1-9' } }) ?? '', /company name/)
  })
  it('no price is taken from the browser: a line is a date or a self-paced course with its places, never both', () => {
    assert.ok(message({ lines: [{ cohortId: DATE, courseId: 5, quantity: 1 }] }))
    assert.ok(message({ lines: [{ quantity: 1 }] }))
    assert.ok(!('pricePence' in startInput.parse(valid({ lines: [{ cohortId: DATE, quantity: 1, pricePence: 1 }] })).lines[0]))
  })
  it('the attempt’s key must be a real one-time key', () => {
    assert.ok(message({ key: 'not-a-key' }))
  })
})

describe('checkLearners: one learner per place, each a different person on a date', () => {
  const lines = [{ cohortId: DATE, quantity: 2 }]
  it('two places, two different learners: fine', () => {
    assert.doesNotThrow(() => checkLearners({ lines, learners: [learner(0, 'a@example.com'), learner(0, 'b@example.com')] }))
  })
  it('fewer learners than places: refused', () => {
    assert.throws(() => checkLearners({ lines, learners: [learner(0, 'a@example.com')] }), /one learner for each place/)
  })
  it('more learners than places: refused', () => {
    assert.throws(() => checkLearners({ lines: [{ cohortId: DATE, quantity: 1 }], learners: [learner(0, 'a@example.com'), learner(0, 'b@example.com')] }), /one learner for each place/)
  })
  it('the same person twice on one date: refused', () => {
    assert.throws(() => checkLearners({ lines, learners: [learner(0, 'a@example.com'), learner(0, 'a@example.com')] }), /same email/)
  })
  it('the same date twice in one booking (two of its packages): the same person on both is refused (QA 26-2)', () => {
    const twice = [{ cohortId: DATE, package: 'Course only', quantity: 1 }, { cohortId: DATE, package: 'Course + first aid', quantity: 1 }]
    assert.throws(() => checkLearners({ lines: twice, learners: [learner(0, 'a@example.com'), learner(1, 'a@example.com')] }), /same email/)
    assert.doesNotThrow(() => checkLearners({ lines: twice, learners: [learner(0, 'a@example.com'), learner(1, 'b@example.com')] }))
  })
  it('the same person on two different dates: fine', () => {
    const two = [{ cohortId: DATE, quantity: 1 }, { courseId: 7, quantity: 1 }]
    assert.doesNotThrow(() => checkLearners({ lines: two, learners: [learner(0, 'a@example.com'), learner(1, 'a@example.com')] }))
  })
  it('a learner for a line that isn’t in the booking: refused', () => {
    assert.throws(() => checkLearners({ lines: [{ cohortId: DATE, quantity: 1 }], learners: [learner(0, 'a@example.com'), learner(3, 'b@example.com')] }))
  })
})

describe('lineMethod: each course labelled by what was paid for it', () => {
  it('nothing left to pay (a £0 course, or a discount covering it all): free, so no card fee', () => {
    assert.equal(lineMethod(0, 0), 'free')
  })
  it('all of it from the wallet: wallet', () => {
    assert.equal(lineMethod(5000, 5000), 'wallet')
  })
  it('anything left for the card: card', () => {
    assert.equal(lineMethod(9900, 0), 'card')
    assert.equal(lineMethod(9900, 5000), 'card')
  })
})
