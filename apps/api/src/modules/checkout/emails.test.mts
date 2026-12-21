// The booking emails (emails.mts, M4-37 to M4-40), with no database: the words made for each reader, who gets what, and the receipt's
// VAT only for a VAT-registered seller. `pnpm test` runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { renderEmail, TEMPLATES, wordsSchema } from '../../emails/templates.mjs'
import {
  byProvider,
  courseSummary,
  dayText,
  failedTemplate,
  joiningVars,
  providerVars,
  receiptCourse,
  receiptPayment,
  receiptVars,
  refundSentence,
  SET_PASSWORD_NOTE,
  SET_PASSWORD_NOTE_STAFF,
  vatPaid,
  viewCode,
  whenLines,
  includesLines,
  type Line,
  type PaidBooking,
} from './emails.mjs'

const line = (over: Partial<Line> = {}): Line => ({
  orderId: 'o1',
  orderRef: 'RT-2026-000001',
  providerId: 'p1',
  title: 'Emergency First Aid at Work',
  packageName: null,
  packageIncludes: null,
  quantity: 1,
  grossPence: 12000,
  discountPence: 0,
  saverPence: 0,
  couponCode: null,
  seller: { name: 'Harbour Training Group', city: 'Manchester', vatNumber: null },
  delivery: 'classroom',
  sessions: [{ date: '2026-11-09', end: '2026-11-09', from: '09:30', to: '16:30' }],
  startsOn: '2026-11-09',
  venue: { name: 'Manchester Training Centre', street: '1 Deansgate', city: 'Manchester', postcode: 'M1 1AE' },
  joinUrl: null,
  details: null,
  learners: [{ id: 'd1', firstName: 'Sam', lastName: 'Taylor', email: 'sam@example.com' }],
  ...over,
})
const booking = (lines: Line[], over: Partial<PaidBooking> = {}): PaidBooking => ({
  id: 'pay1',
  ref: 'BK-2026-000001',
  view: 'a'.repeat(64),
  paidOn: '2026-11-02',
  buyer: { name: 'Sam Taylor', email: 'sam@example.com', company: null, address: '12 High Street, Leeds, LS1 4AB' },
  amountPence: lines.reduce((n, l) => n + l.grossPence - l.discountPence, 0),
  walletPence: 0,
  lines,
  ...over,
})

describe('dates as the site writes them', () => {
  it('a day', () => assert.equal(dayText('2026-11-09'), 'Mon 9 Nov 2026'))
  it('one day', () => assert.deepEqual(whenLines([{ date: '2026-11-09', end: '2026-11-09', from: '09:30', to: '16:30' }]), ['Mon 9 Nov 2026, 09:30 to 16:30']))
  it('days in a row at the same times are one line', () =>
    assert.deepEqual(
      whenLines([
        { date: '2026-11-10', from: '09:00', to: '17:00' },
        { date: '2026-11-09', end: '2026-11-09', from: '09:00', to: '17:00' },
      ]),
      ['Mon 9 Nov 2026 to Tue 10 Nov 2026, 09:00 to 17:00'],
    ))
  it('a session over several days', () => assert.deepEqual(whenLines([{ date: '2026-11-09', end: '2026-11-11', from: '09:00', to: '17:00' }]), ['Mon 9 Nov 2026 to Wed 11 Nov 2026, 09:00 to 17:00']))
  it('days not in a row: each session', () =>
    assert.deepEqual(
      whenLines([
        { date: '2026-11-14', from: '09:00', to: '17:00' },
        { date: '2026-11-21', from: '09:00', to: '17:00' },
      ]),
      ['Sat 14 Nov 2026, 09:00 to 17:00', 'Sat 21 Nov 2026, 09:00 to 17:00'],
    ))
  it('times that differ: each session', () =>
    assert.deepEqual(
      whenLines([
        { date: '2026-11-09', from: '09:00', to: '17:00' },
        { date: '2026-11-10', from: '10:00', to: '14:00' },
      ]),
      ['Mon 9 Nov 2026, 09:00 to 17:00', 'Tue 10 Nov 2026, 10:00 to 14:00'],
    ))
})

describe('courseSummary: a booking’s courses in a few words', () => {
  it('one', () => assert.equal(courseSummary(['A', 'A']), 'A'))
  it('two', () => assert.equal(courseSummary(['A', 'B']), 'A and B'))
  it('more', () => assert.equal(courseSummary(['A', 'B', 'C']), 'A and 2 more'))
})

describe('viewCode: the booking page’s code, as booking.mts checks it (SHA-256 of "view:" and the key)', () => {
  it('a known key', () => assert.equal(viewCode('00000000-0000-4000-8000-000000000000'), 'f74495e3a06b92f828ed92e97cae5834809c038a2c0a9d33ec8d1bb1f8bbc161'))
})

describe('the receipt (M4-37): the seller as it stood, VAT only for a VAT-registered one', () => {
  it('a seller not registered: no VAT, no VAT number', () => {
    const box = receiptCourse(line())
    assert.doesNotMatch(box, /VAT/)
    assert.match(box, /Sold by Harbour Training Group, Manchester/)
    assert.match(box, /£120\.00$/)
  })
  it('a registered seller: its VAT number and the VAT inside what was paid (after the discount, as the basket shows it)', () => {
    const l = line({ seller: { name: 'Harbour Training Group', city: 'Manchester', vatNumber: 'GB123456789' }, discountPence: 1200, saverPence: 1200 })
    assert.equal(vatPaid(l), 1800) // a sixth of £108.00
    const box = receiptCourse(l)
    assert.match(box, /VAT number GB123456789/)
    assert.match(box, /£108\.00, including £18\.00 VAT/)
  })
  it('names the place, the package and the learners', () => {
    const box = receiptCourse(line({ packageName: 'Course + first aid', quantity: 2, grossPence: 24000, learners: [
      { id: 'd1', firstName: 'Sam', lastName: 'Taylor', email: 'sam@example.com' },
      { id: 'd2', firstName: 'Alex', lastName: 'Morgan', email: 'alex@example.com' },
    ] }))
    assert.match(box, /^Emergency First Aid at Work \(Course \+ first aid\)\n/)
    assert.match(box, /Manchester Training Centre, 1 Deansgate, Manchester, M1 1AE/)
    assert.match(box, /2 places: Sam Taylor, Alex Morgan/)
  })
  it('the payment: full price, each discount, the total, wallet and card, VAT and who it was billed to', () => {
    const a = line({ grossPence: 20000, discountPence: 2000, saverPence: 2000, seller: { name: 'A', city: null, vatNumber: 'GB123456789' } })
    const b = line({ orderId: 'o2', providerId: 'p2', grossPence: 5000, discountPence: 500, couponCode: 'SAVE10', seller: { name: 'B', city: null, vatNumber: null } })
    const box = receiptPayment(booking([a, b], { amountPence: 19500, walletPence: 3000 }))
    assert.deepEqual(box.split('\n'), [
      'Paid on Mon 2 Nov 2026',
      'Courses: £250.00',
      'Skill Saver discount: −£20.00',
      'Discount code SAVE10: −£5.00',
      'Total: £225.00',
      'Paid from your wallet credit: £30.00',
      'Paid by card: £195.00',
      'Includes £30.00 VAT',
      'Billed to Sam Taylor, 12 High Street, Leeds, LS1 4AB',
    ])
  })
  it('nothing by card (a free booking): no card line', () => assert.doesNotMatch(receiptPayment(booking([line({ grossPence: 0 })], { amountPence: 0 })), /card/))
  it('"Set your password" only for a guest whose account was made for the booking', () => {
    assert.equal(receiptVars(booking([line()]), true).account, SET_PASSWORD_NOTE)
    assert.equal(receiptVars(booking([line()]), false).account, '')
  })
  it('renders: the courses in boxes, the button to the booking’s own page with its view code; no note left empty', () => {
    const b = booking([line()])
    const email = renderEmail('booking-confirmed', TEMPLATES['booking-confirmed'].words, receiptVars(b, false), 'https://example.com', 'sam@example.com')
    assert.match(email.html, /href="https:\/\/example\.com\/checkout\/confirmation\?payment=BK-2026-000001&v=a{64}"/)
    assert.match(email.html, /<strong style="color:#140342;">Emergency First Aid at Work<\/strong>/)
    assert.doesNotMatch(email.html, /Set your password/)
    assert.doesNotMatch(email.html, /<p style="[^"]*"><\/p>/)
    assert.match(email.text, /Sold by Harbour Training Group, Manchester/)
    assert.doesNotMatch(email.text, /\{/)
    const guest = renderEmail('booking-confirmed', TEMPLATES['booking-confirmed'].words, receiptVars(b, true), 'https://example.com', 'sam@example.com')
    assert.match(guest.html, /choose Set your password/)
    assert.doesNotMatch(guest.html, /\/login|auth\/confirm/) // no sign-in link: the booking's page emails one
  })
})

describe('a booking our team made (decided 15 Dec 2026): invoice or free, no card or wallet', () => {
  const staff = (method: 'invoice' | 'free', grossPence: number) =>
    booking([line({ grossPence, discountPence: 0, saverPence: 0, couponCode: null })], { id: 'o1', ref: 'RT-2026-000001', view: null, amountPence: 0, walletPence: 0, staff: method, page: '/account/bookings/RT-2026-000001' })
  it('invoice: paid by invoice, the full total', () => {
    const box = receiptPayment(staff('invoice', 25000)).split('\n')
    assert.equal(box[0], 'Paid on Mon 2 Nov 2026')
    assert.ok(box.includes('Paid by invoice: £250.00'))
    assert.ok(!box.some((x) => /card|wallet/i.test(x)))
  })
  it('free: booked on, no charge, nothing said to be paid', () => {
    const box = receiptPayment(staff('free', 0)).split('\n')
    assert.equal(box[0], 'Booked on Mon 2 Nov 2026')
    assert.ok(box.includes('No charge: a free place booked by our team'))
    assert.ok(!box.some((x) => /^Paid/.test(x)))
  })
  it('the receipt’s button opens the booking in the account; a new account is pointed to Forgot password?', () => {
    const b = staff('invoice', 25000)
    assert.equal(receiptVars(b, true).account, SET_PASSWORD_NOTE_STAFF)
    const email = renderEmail('booking-confirmed', TEMPLATES['booking-confirmed'].words, receiptVars(b, true), 'https://example.com', 'sam@example.com')
    assert.match(email.html, /href="https:\/\/example\.com\/account\/bookings\/RT-2026-000001"/)
    assert.doesNotMatch(email.html, /checkout\/confirmation/)
    assert.match(email.text, /Forgot password\?/)
  })
  it('a date to be arranged is never worded as self-paced, and the provider is told the learners hear later', () => {
    const arranged = line({ delivery: 'arranged', sessions: [], startsOn: null, venue: null })
    const b = booking([arranged], { staff: 'invoice', view: null })
    assert.match(receiptCourse(arranged), /Date to be arranged: each learner gets their joining instructions by email once it is set\./)
    assert.doesNotMatch(receiptCourse(arranged), /Self-paced/)
    const p = providerVars(b, b.lines, 'A')
    assert.match(p.bookings, /Date to be arranged: our team will set it and tell you\./)
    assert.equal(p.joining, 'For a date still to be arranged, each learner gets their joining instructions once our team sets it.')
    assert.match(providerVars(booking([line()]), booking([line()]).lines, 'A').joining, /^We have emailed each learner/)
  })
  it('the provider’s notice says who booked it and how it was paid', () => {
    assert.match(providerVars(staff('invoice', 25000), staff('invoice', 25000).lines, 'A').bookings, /Booked by our team, paid by invoice/)
    assert.match(providerVars(staff('free', 0), staff('free', 0).lines, 'A').bookings, /Booked by our team as a free place: no payment/)
    assert.match(providerVars(booking([line()]), booking([line()]).lines, 'A').bookings, /Paid online/)
  })
})

describe('joining instructions (M4-38): one learner, one course', () => {
  const b = booking([line()], { buyer: { name: 'Jordan Lee', email: 'jordan@example.com', company: null, address: '' } })
  const alex = { id: 'd2', firstName: 'Alex', lastName: 'Morgan', email: 'alex@example.com' }
  it('a classroom date: when and the venue, who booked it', () => {
    const v = joiningVars(b, line(), alex)
    assert.equal(v.firstName, 'Alex')
    assert.match(v.sessions, /^When\nMon 9 Nov 2026, 09:30 to 16:30\n\nWhere\nManchester Training Centre\n1 Deansgate, Manchester, M1 1AE/)
    assert.match(v.sessions, /Booked by Jordan Lee/)
  })
  it('the buyer’s own place doesn’t say who booked it', () => assert.doesNotMatch(joiningVars(b, line(), { ...alex, email: 'JORDAN@example.com' }).sessions, /Booked by/))
  it('live online with its link', () => assert.match(joiningVars(b, line({ delivery: 'live-online', venue: null, joinUrl: 'https://zoom.us/j/123' }), alex).sessions, /Live online\. Join with this link:\nhttps:\/\/zoom\.us\/j\/123/))
  it('live online with no link yet says so', () => assert.match(joiningVars(b, line({ delivery: 'live-online', venue: null }), alex).sessions, /joining link isn’t on this date yet/))
  it('self-paced: the provider sends how to start', () => assert.match(joiningVars(b, line({ delivery: 'self-paced', venue: null, sessions: [], startsOn: null }), alex).sessions, /^How to start\nThis course is self-paced: Harbour Training Group will send you how to start\./))
  it('the provider’s own words about the date', () => assert.match(joiningVars(b, line({ details: 'Lunch is provided.' }), alex).sessions, /From Harbour Training Group\nLunch is provided\./))
  it('renders with no button', () => {
    const email = renderEmail('joining-instructions', TEMPLATES['joining-instructions'].words, joiningVars(b, line(), alex), 'https://example.com', alex.email)
    assert.match(email.html, /Hi Alex,/)
    assert.doesNotMatch(email.html, /display:inline-block/)
  })
})

describe('the provider’s notice (M4-39): one per provider, names but no payment details', () => {
  const a = line()
  const c = line({ orderId: 'o2', orderRef: 'RT-2026-000002', providerId: 'p2', title: 'CCTV', seller: { name: 'Other', city: null, vatNumber: null } })
  const d = line({ orderId: 'o3', orderRef: 'RT-2026-000003', title: 'Fire Marshal' })
  it('groups by provider', () => assert.deepEqual([...byProvider([a, c, d]).entries()].map(([k, v]) => [k, v.map((l) => l.orderId)]), [['p1', ['o1', 'o3']], ['p2', ['o2']]]))
  it('each course: date, place, learners, full price, order; never the buyer’s email or address', () => {
    const b = booking([a, c, d], { buyer: { name: 'Jordan Lee', email: 'jordan@example.com', company: 'Harbour Facilities Ltd', address: '12 High Street, Leeds' } })
    const v = providerVars(b, byProvider(b.lines).get('p1')!, 'Harbour Training Group')
    assert.equal(v.buyer, 'Jordan Lee (Harbour Facilities Ltd)')
    assert.equal(v.course, 'Emergency First Aid at Work and Fire Marshal')
    assert.match(v.bookings, /1 place: Sam Taylor/)
    assert.match(v.bookings, /Price: £120\.00/)
    assert.match(v.bookings, /Order RT-2026-000003/)
    assert.doesNotMatch(v.bookings, /CCTV/)
    assert.doesNotMatch(JSON.stringify(v), /jordan@example\.com|High Street|card/i)
  })
  it('a live online date with no joining link asks for one', () => assert.match(providerVars(booking([a]), [line({ delivery: 'live-online', venue: null })], 'X').bookings, /No joining link on this date yet/))
})

describe('payment not completed (M4-40)', () => {
  it('a refused card: nothing charged, back to the basket', () => {
    assert.equal(failedTemplate('declined'), 'payment-failed')
    assert.equal(failedTemplate('too_many_declines'), 'payment-failed')
    const email = renderEmail('payment-failed', TEMPLATES['payment-failed'].words, TEMPLATES['payment-failed'].sample, 'https://example.com', 'sam@example.com')
    assert.match(email.text, /Nothing has been charged/)
    assert.match(email.html, /href="https:\/\/example\.com\/basket"/)
  })
  it('a late payment refunded: says it was refunded in full, never that nothing was charged', () => {
    for (const why of ['places_gone', 'cancelled', 'wallet_returned', 'wrong_amount'] as const) assert.equal(failedTemplate(why), 'payment-refunded')
    const email = renderEmail('payment-refunded', TEMPLATES['payment-refunded'].words, TEMPLATES['payment-refunded'].sample, 'https://example.com', 'sam@example.com')
    assert.match(email.text, /refunded your payment of £183\.90 in full/)
    assert.doesNotMatch(email.text, /Nothing has been charged/)
  })
  it('wallet credit used is said to be back in the wallet', () => {
    assert.equal(refundSentence(15000, 0), 'we have refunded your payment of £150.00 in full to the card you paid with.')
    assert.match(refundSentence(15000, 3000), /and the £30\.00 of wallet credit you used is back in your wallet\.$/)
  })
})

describe('every booking email’s sample renders for Admin › Emails, with no placeholder left', () => {
  for (const key of ['booking-confirmed', 'joining-instructions', 'provider-new-booking', 'payment-failed', 'payment-refunded']) {
    it(key, () => {
      const t = TEMPLATES[key]
      assert.equal(t.status, 'live')
      assert.ok(wordsSchema(key).safeParse(t.words).success, `${key}: its built-in words would be refused on save`)
      const email = renderEmail(key, t.words, t.sample, 'https://example.com', 'x@example.com')
      assert.doesNotMatch(email.subject + email.html + email.text, /\{[a-zA-Z]+\}/)
      for (const m of (t.words.subject + t.words.heading + t.words.body + t.words.button + t.footer).matchAll(/\{([a-zA-Z]+)\}/g)) assert.ok(t.placeholders.includes(m[1]), `${key}: {${m[1]}} isn’t listed`)
    })
  }
})

describe('includesLines: what a package also includes, for each reader (M4-51)', () => {
  const inc = (dated: boolean) => line({ packageName: 'Course + first aid', packageIncludes: [{ id: 9, name: 'Emergency First Aid at Work', dated }] })
  it('a course taught on dates: the provider arranges its date', () => {
    assert.deepEqual(includesLines(inc(true), 'learner'), ['Your package also includes Emergency First Aid at Work: Harbour Training Group will contact you to arrange its date.'])
    assert.deepEqual(includesLines(inc(true), 'buyer'), ['Includes Emergency First Aid at Work: Harbour Training Group will contact each learner to arrange its date.'])
    assert.deepEqual(includesLines(inc(true), 'provider'), ['Includes Emergency First Aid at Work: contact each learner to arrange its date.'])
  })
  it('a self-paced one: the provider sends how to start', () => assert.deepEqual(includesLines(inc(false), 'provider'), ['Includes Emergency First Aid at Work: send each learner how to start.']))
  it('nothing else included: nothing', () => assert.deepEqual(includesLines(line(), 'learner'), []))
  it('the receipt and the learner’s and provider’s emails say it', () => {
    assert.match(receiptCourse(inc(true)), /contact each learner to arrange its date/)
    assert.match(joiningVars(booking([inc(true)]), inc(true), inc(true).learners[0]).sessions, /Also in your package\nYour package also includes Emergency First Aid at Work/)
    assert.match(providerVars(booking([inc(true)]), [inc(true)], 'Harbour Training Group').bookings, /contact each learner to arrange its date/)
  })
})

describe('an order taken by hand (M5-37, M5-40): the receipt of a provider’s free place', () => {
  it('says no charge, from the provider', () => {
    const box = receiptPayment(booking([line({ grossPence: 0, method: 'free', channel: 'provider' })], { amountPence: 0 }))
    assert.match(box, /No charge: a free place from /)
  })
  it('a checkout booked free by a 100% code says nothing of the kind', () =>
    assert.doesNotMatch(receiptPayment(booking([line({ grossPence: 0, method: 'free', channel: 'online' })], { amountPence: 0 })), /free place from/))
})
