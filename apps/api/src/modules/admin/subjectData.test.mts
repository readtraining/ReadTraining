import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

import { ACTIVITY_ACTIONS, NOT_ABOUT_PERSON, activityLine, refundKind, refundStatus } from './subjectData.mjs'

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

// Milestone 5's refunds in the report (J2, UK GDPR Article 15): the customer's own words and the provider's reply, our team's internal
// reasons never (H1)
describe('subject access report: refunds', () => {
  it('words a refund the way the customer sees it', () => {
    assert.equal(refundKind('refund', 'learner'), 'Refund you asked for')
    assert.equal(refundKind('refund', 'staff'), 'Refund by ReadTraining')
    assert.equal(refundKind('refund', 'system'), 'Refund by ReadTraining')
    assert.equal(refundKind('cancel', 'staff'), 'Booking cancelled by ReadTraining')
    assert.equal(refundStatus('requested', 'learner', null), 'Waiting for the training provider')
    assert.equal(refundStatus('requested', 'staff', null), 'Waiting for a decision')
    // approved before refunds were automatic: settled by hand
    assert.equal(refundStatus('approved', 'staff', null), 'Refunded')
    assert.equal(refundStatus('approved', 'staff', 'stripe'), 'Approved, being refunded')
    for (const s of ['accepted', 'approved', 'refunded', 'rejected', 'declined', 'failed', 'withdrawn']) assert.notEqual(refundStatus(s, 'learner', 'stripe'), 'Other', s)
  })
  it('quotes the customer’s own reason and the provider’s reply, never our team’s own notes', () => {
    assert.equal(activityLine('refund.requested', { pounds: '120.00', reason: 'I can’t make the date' }, '', 'BK-2026-000001'), 'You asked for a refund of £120.00 on booking BK-2026-000001: “I can’t make the date”')
    assert.equal(activityLine('provider.refund_rejected', { reason: 'Outside our 14-day terms' }, 'provider', 'BK-2026-000001'), 'The training provider didn’t accept your refund request on booking BK-2026-000001: “Outside our 14-day terms”')
    assert.doesNotMatch(activityLine('admin.refund_paid_another_way', { pounds: '50.00', reason: 'Sent from the business account, ref 4471' }, 'admin', 'BK-2026-000001')!, /4471/)
    // our team's reasons are the person's own data (the user 21 Dec: H1 is about providers): shown
    assert.match(activityLine('admin.refund_requested', { pounds: '50.00', reason: 'Goodwill after complaint #12' }, 'admin', 'RT-2026-000001')!, /complaint/)
    assert.match(activityLine('admin.order_cancelled', { pounds: '50.00', reason: 'The date was moved' }, 'admin', 'RT-2026-000001')!, /date was moved/)
    assert.doesNotMatch(activityLine('refund.failed', { pounds: '50.00', reason: 'expired_or_canceled_card', stripe: 're_123' }, 'system', 'BK-2026-000001')!, /expired|re_123/)
    assert.match(activityLine('admin.refund_declined', { pounds: '50.00', reason: 'Outside the terms' }, 'admin', 'BK-2026-000001')!, /Outside the terms/)
  })
})

// Every booking, refund, checkout and dispute action in the code is decided: shown to the person (OWN, ABOUT_ACCOUNT, ABOUT_BOOKING) or
// in NOT_ABOUT_PERSON with its reason, so a new one can never be left out of a subject access report unnoticed (J2)
describe('subject access report: every booking and refund action is decided', () => {
  const src = fileURLToPath(new URL('../../', import.meta.url))
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.mts') && !e.name.endsWith('.test.mts') ? [join(dir, e.name)] : [])
  const code = files(src).map((f) => ({ f, text: readFileSync(f, 'utf8') }))
  // an action string literal with one of the prefixes about bookings, refunds, payments and disputes
  const LITERAL = /['"`]((?:refund|checkout|enquiry)\.[a-z_]+|email\.(?:refund|booking|payment|joining|provider_booking|admin_refund|enquiry|new_enquiry|admin_new_enquiry)[a-z_]*|(?:admin|provider)\.(?:refund|enquiry)_[a-z_]+|stripe\.(?:dispute|refund)[a-z_]*)['"`]/g
  // the same prefixes' strings that are not activity actions
  const NOT_ACTIONS: Record<string, string> = {
    'refund.created': 'a Stripe event type (stripe/webhook.mts)',
    'refund.updated': 'a Stripe event type (stripe/webhook.mts)',
    'checkout.booking': 'a tRPC procedure path (index.mts)',
  }
  // the refund emails' actions are built from their template's name (refundEmails.mts once: email.<template>_sent): every template
  // named in refundEmails.mts, or in a file sending through its `once`
  const templates = new Set([...readFileSync(join(src, 'emails/templates.mts'), 'utf8').matchAll(/^ {2}'([a-z-]+)': \{/gm)].map((m) => m[1]))
  const viaOnce = code.filter(({ f, text }) => f.endsWith('refundEmails.mts') || /import\s*\{[^}]*\bonce\b[^}]*\}\s*from\s*'[^']*refundEmails\.mjs'/.test(text))

  const found = new Map<string, string>()
  for (const { f, text } of code) for (const m of text.matchAll(LITERAL)) if (!found.has(m[1])) found.set(m[1], f)
  // the enquiry emails' actions are built from their template's name the same way (enquiries/emails.mts once: email.<template>_sent)
  for (const { f, text } of code.filter(({ f }) => /enquiries[\\/]emails\.mts$/.test(f))) {
    for (const m of text.matchAll(/'([a-z]+(?:-[a-z]+)+)'/g)) if (templates.has(m[1])) found.set(`email.${m[1].replace(/-/g, '_')}_sent`, f)
  }
  for (const { f, text } of viaOnce) {
    for (const m of text.matchAll(/'([a-z]+(?:-[a-z]+)+)'/g)) if (templates.has(m[1])) found.set(`email.${m[1].replace(/-/g, '_')}_sent`, f)
  }

  it('finds the actions (the scan works)', () => {
    for (const a of ['refund.requested', 'checkout.paid', 'email.refund_done_sent', 'email.refund_due_soon_sent', 'stripe.dispute_opened', 'enquiry.sent', 'email.enquiry_received_sent', 'admin.enquiry_passed']) assert.ok(found.has(a), a)
  })
  it('each is listed for the person or marked not about them', () => {
    const decided = new Set([...ACTIVITY_ACTIONS.own, ...ACTIVITY_ACTIONS.aboutAccount, ...ACTIVITY_ACTIONS.aboutBooking, ...ACTIVITY_ACTIONS.aboutEnquiry, ...Object.keys(NOT_ABOUT_PERSON), ...Object.keys(NOT_ACTIONS)])
    const missing = [...found].filter(([a]) => !decided.has(a)).map(([a, f]) => `${a} (${f.slice(src.length)})`)
    assert.deepEqual(missing, [], `decide each in subjectData.mts (a list, or NOT_ABOUT_PERSON with its reason): ${missing.join(', ')}`)
  })
  it('an action is never both shown and marked not about the person, and each mark has a reason', () => {
    for (const a of [...ACTIVITY_ACTIONS.own, ...ACTIVITY_ACTIONS.aboutAccount, ...ACTIVITY_ACTIONS.aboutBooking, ...ACTIVITY_ACTIONS.aboutEnquiry]) assert.ok(!(a in NOT_ABOUT_PERSON), a)
    for (const [a, why] of Object.entries(NOT_ABOUT_PERSON)) assert.ok(why.length > 10, a)
  })
})
