import { siteContent, sql } from '@readtraining/db'
import { z } from 'zod'

import type { db as Db } from '../lib/db.mjs'
import type { Email } from '../lib/email.mjs'
import { button, escape, page, quote } from './layout.mjs'

// Every automated email the platform sends (Part B, B3: Notifications & Email Templates). Each has built-in words that an admin
// with the "content" switch can change (saved as site_content key `email:<key>`, with its history); the frame, the links and
// who gets it stay in code. Words are plain text: a blank line starts a new paragraph, a line starting "- " is a bullet, and
// {placeholders} are filled in when the email is sent. A paragraph that is only {message} shows as the team's quoted note.
//
// `status`: 'live' emails are sent today; 'later' ones have their words ready but no sender yet (each starts with its own later feature);
// 'auth' ones are sent by Supabase sign-in (their wording is in supabase/templates), listed so the team sees every email.

export type Words = { subject: string; heading: string; body: string; button: string }
type Template = {
  name: string
  audience: 'Learner' | 'Provider' | 'Business' | 'Admin' | 'Everyone'
  trigger: string
  status: 'live' | 'later' | 'auth'
  placeholders: string[] // the ones these words may use
  required?: string[] // ones the words must keep
  link?: (siteUrl: string, vars: Record<string, string>) => string // the button's address (no link, no button)
  footer: string
  words: Words
  sample: Record<string, string>
}

const PERSON = { firstName: 'Sam' }
const PROVIDER = { ...PERSON, provider: 'Harbour Training Group' }
const BOOKING = { ...PERSON, course: 'Emergency First Aid at Work', date: 'Mon, 9 Nov 2026, 09:30', place: 'Manchester Training Centre, M1 1AE', reference: 'RT-2026-074306', total: '£183.90', provider: 'Harbour Training Group' }

export const TEMPLATES: Record<string, Template> = {
  welcome: {
    name: 'Welcome',
    audience: 'Learner',
    trigger: 'After a person signs in for the first time with a confirmed email address.',
    status: 'live',
    placeholders: ['firstName'],
    link: (s) => `${s}/courses`,
    footer: 'You are receiving this because you created a ReadTraining account.',
    words: {
      subject: 'Welcome to ReadTraining',
      heading: 'Welcome to ReadTraining',
      body: 'Hi {firstName},\n\nYour account is ready. Here is what you can do:\n\n- Compare accredited courses near you or online, and book in a few clicks.\n- Keep your bookings, certificates and receipts in one place.\n- Save courses to come back to later.',
      button: 'Find a course',
    },
    sample: PERSON,
  },
  'business-ready': {
    name: 'Business account ready',
    audience: 'Business',
    trigger: 'When someone creates a business account (it works straight away).',
    status: 'live',
    placeholders: ['firstName', 'business'],
    link: (s) => `${s}/business`,
    footer: 'You are receiving this because you created a business account for {business} on ReadTraining.',
    words: {
      subject: 'Your business account for {business} is ready',
      heading: 'Your business account is ready',
      body: 'Hi {firstName},\n\nYour business account for {business} is set up and ready to use. From it you can book training for your team in one go and keep your team’s bookings and certificates together.\n\nYou can switch between your own account and the business account at any time from the menu.',
      button: 'Open your business account',
    },
    sample: { ...PERSON, business: 'Harbour Facilities Ltd' },
  },
  'provider-received': {
    name: 'Provider application received',
    audience: 'Provider',
    trigger: 'When someone applies to become a provider, or applies again after not being approved.',
    status: 'live',
    placeholders: ['firstName', 'provider'],
    link: (s) => `${s}/provider`,
    footer: 'You are receiving this because you applied to list {provider} on ReadTraining.',
    words: {
      subject: 'We’ve received your application for {provider}',
      heading: 'Thank you for applying',
      body: 'Hi {firstName},\n\nThank you for applying to list {provider} on ReadTraining. Our team will check your details and email you with a decision.\n\nWhile you wait, you can fill in your profile, add your venues and start building your courses. You can send courses for approval once your account is approved.',
      button: 'Open your provider workspace',
    },
    sample: PROVIDER,
  },
  'provider-approved': {
    name: 'Provider approved',
    audience: 'Provider',
    trigger: 'When an admin approves a provider account.',
    status: 'live',
    placeholders: ['firstName', 'provider'],
    link: (s) => `${s}/provider`,
    footer: 'You are receiving this because you manage {provider} on ReadTraining.',
    words: {
      subject: '{provider} is approved on ReadTraining',
      heading: 'Your provider account is approved',
      body: 'Hi {firstName},\n\nGood news: your provider account is approved.\n\nNext, add or finish your courses and dates in your provider workspace, turn bookings on for their dates, and send the courses to us. Once we’ve checked a course, it goes live on ReadTraining, where learners can find it, and your provider profile appears in our list of training providers.',
      button: 'Open your provider workspace',
    },
    sample: PROVIDER,
  },
  'provider-changes': {
    name: 'Provider: changes needed',
    audience: 'Provider',
    trigger: 'When an admin asks a provider for changes before approving them.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'message'],
    required: ['message'],
    // the workspace's Account review page: the team's message, where to make each change, and "send for review"
    link: (s) => `${s}/provider/review`,
    footer: 'You are receiving this because you manage {provider} on ReadTraining.',
    words: {
      subject: '{provider}: changes needed before approval',
      heading: 'A few changes before we can approve you',
      body: 'Hi {firstName},\n\nWe have looked at your provider account and need a few changes before we can approve it:\n\n{message}',
      button: 'Make the changes',
    },
    sample: { ...PROVIDER, message: 'Please add your company registration number and upload your insurance certificate.' },
  },
  'provider-rejected': {
    name: 'Provider not approved',
    audience: 'Provider',
    trigger: 'When an admin turns down a provider application.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'message'],
    required: ['message'],
    footer: 'You are receiving this because you manage {provider} on ReadTraining.',
    words: {
      subject: '{provider}: your provider application',
      heading: 'Your provider application was not approved',
      body: 'Hi {firstName},\n\nWe are sorry, but we can’t approve your provider account. The reason:\n\n{message}',
      button: '',
    },
    sample: { ...PROVIDER, message: 'We could not confirm that your centre is approved by an awarding body for the courses you listed.' },
  },
  'provider-suspended': {
    name: 'Provider suspended',
    audience: 'Provider',
    trigger: 'When an admin suspends a provider account.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'message'],
    required: ['message'],
    footer: 'You are receiving this because you manage {provider} on ReadTraining.',
    words: {
      subject: '{provider} is suspended on ReadTraining',
      heading: 'Your provider account is suspended',
      body: 'Hi {firstName},\n\nYour provider account is suspended. You can still sign in and see your workspace, but you can’t make changes and your courses can’t be booked. The reason:\n\n{message}',
      button: '',
    },
    sample: { ...PROVIDER, message: 'Three learners reported that the course on 2 November did not run and were not contacted.' },
  },
  'provider-reinstated': {
    name: 'Provider active again',
    audience: 'Provider',
    trigger: 'When an admin lifts a provider’s suspension.',
    status: 'live',
    placeholders: ['firstName', 'provider'],
    link: (s) => `${s}/provider`,
    footer: 'You are receiving this because you manage {provider} on ReadTraining.',
    words: {
      subject: '{provider} is active again on ReadTraining',
      heading: 'Your provider account is active again',
      body: 'Hi {firstName},\n\nYour provider account is no longer suspended. Everything works as before.',
      button: 'Open your provider workspace',
    },
    sample: PROVIDER,
  },
  'course-received': {
    name: 'Course received for review',
    audience: 'Provider',
    trigger: 'When a provider sends a course for approval.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'course'],
    link: (s, v) => `${s}/provider/courses/${v.courseId ?? ''}`,
    footer: 'You are receiving this because you manage {provider} on ReadTraining.',
    words: {
      subject: 'We’re reviewing {course}',
      heading: 'Your course is with our team',
      body: 'Hi {firstName},\n\nThank you for sending {course} for approval. Our team will check it and email you when it is live, or if anything needs changing.\n\nYou can still edit the course while it is waiting: your changes stay with our team, who check the latest version.',
      button: 'Open the course',
    },
    sample: { ...PROVIDER, course: 'Emergency First Aid at Work', courseId: '1000' },
  },
  'course-approved': {
    name: 'Course approved',
    audience: 'Provider',
    trigger: 'When an admin approves a course a provider sent for approval.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'course'],
    link: (s, v) => `${s}/provider/courses/${v.courseId ?? ''}`,
    footer: 'You are receiving this because you manage {provider} on ReadTraining.',
    words: {
      subject: '{course} is live on ReadTraining',
      heading: 'Your course is live',
      body: 'Hi {firstName},\n\nWe have checked {course} and it is now live. Learners can see it on ReadTraining.',
      button: 'Open the course',
    },
    sample: { ...PROVIDER, course: 'Emergency First Aid at Work', courseId: '1000' },
  },
  'course-changes': {
    name: 'Course: changes needed',
    audience: 'Provider',
    trigger: 'When an admin asks a provider to change a course before it goes live.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'course', 'message'],
    required: ['message'],
    link: (s, v) => `${s}/provider/courses/${v.courseId ?? ''}`,
    footer: 'You are receiving this because you manage {provider} on ReadTraining.',
    words: {
      subject: '{course}: changes needed before it goes live',
      heading: 'A few changes before your course goes live',
      body: 'Hi {firstName},\n\nWe have looked at {course} and need a few changes before it can go live:\n\n{message}\n\nMake the changes, then send the course for approval again.',
      button: 'Make the changes',
    },
    sample: { ...PROVIDER, course: 'Emergency First Aid at Work', courseId: '1000', message: 'Please add the exam details: the pass mark and how long the assessment takes.' },
  },
  'staff-changes': {
    name: 'Changes made by our team',
    audience: 'Provider',
    trigger: 'When a ReadTraining admin finishes editing the provider’s courses, dates or price plan wording from the admin (one email per visit).',
    status: 'live',
    placeholders: ['firstName', 'provider', 'changes'],
    link: (s) => `${s}/provider`,
    footer: 'You are receiving this because you manage {provider} on ReadTraining.',
    words: {
      subject: 'Our team made changes to {provider} on ReadTraining',
      heading: 'Our team made some changes',
      body: 'Hi {firstName},\n\nA member of the ReadTraining team made these changes to your courses and dates:\n\n{changes}\n\nYou can see everything in your workspace. If anything looks wrong, reply to this email and we’ll sort it out.',
      button: 'Open your workspace',
    },
    sample: { ...PROVIDER, changes: 'Updated the course “Emergency First Aid at Work”\nChanged the wording of the price plan “Standard packages”' },
  },
  'course-change-approved': {
    name: 'Course change approved',
    audience: 'Provider',
    trigger: 'When an admin approves a change to a live or paused course.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'course'],
    link: (s, v) => `${s}/provider/courses/${v.courseId ?? ''}`,
    footer: 'You are receiving this because you manage {provider} on ReadTraining.',
    words: {
      subject: 'Your changes to {course} are approved',
      heading: 'Your changes are approved',
      body: 'Hi {firstName},\n\nWe have checked and approved your changes to {course}. Learners see them whenever the course is on the site.',
      button: 'Open the course',
    },
    sample: { ...PROVIDER, course: 'Emergency First Aid at Work', courseId: '1000' },
  },
  'course-change-rejected': {
    name: 'Course change not approved',
    audience: 'Provider',
    trigger: 'When an admin turns down a change to a live or paused course.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'course', 'message'],
    required: ['message'],
    link: (s, v) => `${s}/provider/courses/${v.courseId ?? ''}`,
    footer: 'You are receiving this because you manage {provider} on ReadTraining.',
    words: {
      subject: 'Your changes to {course} were not approved',
      heading: 'Your changes were not approved',
      body: 'Hi {firstName},\n\nWe could not approve your changes to {course}, so the course keeps the version it had before:\n\n{message}\n\nYou can edit the course and send the changes again.',
      button: 'Open the course',
    },
    sample: { ...PROVIDER, course: 'Emergency First Aid at Work', courseId: '1000', message: 'The new title names a qualification the course does not lead to.' },
  },
  'course-paused': {
    name: 'Course paused by ReadTraining',
    audience: 'Provider',
    trigger: 'When an admin takes a live course off the site.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'course', 'message'],
    required: ['message'],
    link: (s, v) => `${s}/provider/courses/${v.courseId ?? ''}`,
    footer: 'You are receiving this because you manage {provider} on ReadTraining.',
    words: {
      subject: '{course} has been paused',
      heading: 'Your course has been paused',
      body: 'Hi {firstName},\n\nWe have taken {course} off ReadTraining for now. Its dates are kept, and learners who already booked keep their places.\n\n{message}\n\nReply to this email if you have any questions.',
      button: 'Open the course',
    },
    sample: { ...PROVIDER, course: 'Emergency First Aid at Work', courseId: '1000', message: 'We have had complaints that the venue address is wrong. Please check it and contact us.' },
  },
  'course-resumed': {
    name: 'Course back live',
    audience: 'Provider',
    trigger: 'When an admin puts back live a course our team paused.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'course'],
    link: (s, v) => `${s}/provider/courses/${v.courseId ?? ''}`,
    footer: 'You are receiving this because you manage {provider} on ReadTraining.',
    words: {
      subject: '{course} is back on ReadTraining',
      heading: 'Your course is back live',
      body: 'Hi {firstName},\n\nWe have put {course} back on ReadTraining. Learners can see it and book its dates again.',
      button: 'Open the course',
    },
    sample: { ...PROVIDER, course: 'Emergency First Aid at Work', courseId: '1000' },
  },
  'shared-page-paused': {
    name: 'Course page taken off the site',
    audience: 'Provider',
    trigger: 'When an admin takes off the site a shared course page that the provider’s live courses are listed on.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'course', 'page'],
    link: (s) => `${s}/provider/courses`,
    footer: 'You are receiving this because you manage {provider} on ReadTraining.',
    words: {
      subject: 'The {page} course page is off ReadTraining for now',
      heading: 'A course page your course is on is off the site',
      body: 'Hi {firstName},\n\nWe have taken the {page} course page off ReadTraining for now. Until it is back, learners won’t find what you list on it in our course search: {course}.\n\nYour dates are kept, and learners who already booked keep their places. You don’t need to do anything.\n\nReply to this email if you have any questions.',
      button: 'Open your courses',
    },
    sample: { ...PROVIDER, course: 'Emergency First Aid at Work', page: 'Emergency First Aid at Work' },
  },
  // M4-37: one per payment, every course in it. A payment receipt from ReadTraining as the booking agent (plan R1): each course
  // names its seller as it stood on the day, with VAT only for a VAT-registered one. {courses}, {payment} and {account} are made in
  // code (modules/checkout/emails.mts); the button opens the booking's own page with its view code.
  'booking-confirmed': {
    required: ['courses', 'payment'], // the boxes made in code (BLOCKS): the receipt and details can't be deleted (QA review)
    name: 'Booking confirmed and receipt',
    audience: 'Learner',
    trigger: 'When a booking is paid, or our team books for a customer (one email per booking, to whoever booked it, with every course in it).',
    status: 'live',
    placeholders: ['firstName', 'reference', 'course', 'total', 'courses', 'payment', 'account'],
    // a staff booking's page is in the buyer's account (`page`); an online one opens its own booking page with its view code
    link: (s, v) => (v.page ? `${s}${v.page}` : `${s}/checkout/confirmation?payment=${encodeURIComponent(v.reference ?? '')}${v.view ? `&v=${v.view}` : ''}`),
    footer: 'You are receiving this because you booked a course on ReadTraining.',
    words: {
      subject: 'Booking confirmed: {course}',
      heading: 'Your booking is confirmed',
      body: 'Hi {firstName},\n\nThank you for booking with ReadTraining. Your booking {reference} is confirmed. This email is your receipt.\n\n{courses}\n\n{payment}\n\nEach learner gets their own email with the joining instructions: the days and times, and the venue or the joining link.\n\n{account}\n\nReadTraining takes bookings and payments as the booking agent for the training providers named above: each provider sells and runs its own course. This is a payment receipt, not a VAT invoice.',
      button: 'View your booking',
    },
    sample: {
      firstName: 'Sam',
      reference: 'BK-2026-074306',
      course: 'Emergency First Aid at Work',
      total: '£183.90',
      courses: 'Emergency First Aid at Work (Course + first aid)\nMon 9 Nov 2026, 09:30 to 16:30\nManchester Training Centre, 1 Deansgate, Manchester, M1 1AE\n1 place: Sam Taylor\nSold by Harbour Training Group, Manchester. VAT number GB123456789\n£183.90, including £30.65 VAT',
      payment: 'Paid on Mon 2 Nov 2026\nCourses: £203.90\nSkill Saver discount: −£20.00\nTotal: £183.90\nPaid by card: £183.90\nBilled to Sam Taylor, 12 High Street, Leeds, LS1 4AB',
      account: 'We saved this booking to a ReadTraining account for this email address. To log in and see your bookings there, open your booking and choose Set your password.',
    },
  },
  // M4-38: one to each learner on the booking (order_delegates), for each course they have a place on. {sessions} is made in code.
  'joining-instructions': {
    required: ['sessions'], // the boxes made in code (BLOCKS): the receipt and details can't be deleted (QA review)
    name: 'Joining instructions',
    audience: 'Learner',
    trigger: 'When a booking is paid, or our team books for a customer: one email to each learner on it, for each course they have a place on.',
    status: 'live',
    placeholders: ['firstName', 'course', 'provider', 'reference', 'sessions'],
    footer: 'You are receiving this because you have a place on a course booked on ReadTraining.',
    words: {
      subject: 'Joining instructions: {course}',
      heading: 'Your joining instructions',
      body: 'Hi {firstName},\n\nYou have a place on {course} with {provider}. Here is what you need to join it.\n\n{sessions}\n\nKeep this email so you have the details to hand. If anything here is unclear, reply to this email and we’ll help.',
      button: '',
    },
    sample: {
      firstName: 'Alex',
      course: 'Emergency First Aid at Work',
      provider: 'Harbour Training Group',
      reference: 'BK-2026-074306',
      sessions: 'When\nMon 9 Nov 2026, 09:30 to 16:30\n\nWhere\nManchester Training Centre\n1 Deansgate, Manchester, M1 1AE\n\nFrom Harbour Training Group\nLunch is provided. Please arrive by 09:15.\n\nYour booking\nBooking reference BK-2026-074306\nBooked by Sam Taylor',
    },
  },
  // M4-40: a booking that wasn't paid (a card declined): once per booking, nothing charged, back to the basket
  'payment-failed': {
    name: 'Payment not completed',
    audience: 'Learner',
    trigger: 'When a card is declined for a booking, or a booking is cancelled after too many declined cards (once per booking).',
    status: 'live',
    placeholders: ['firstName', 'reference', 'course', 'reason'],
    link: (s) => `${s}/basket`,
    footer: 'You are receiving this because you started a booking on ReadTraining.',
    words: {
      subject: 'Your booking {reference} wasn’t completed',
      heading: 'Your booking wasn’t completed',
      body: 'Hi {firstName},\n\nWe couldn’t take the payment for your booking {reference} for {course}. {reason}\n\nNothing has been charged, and the course isn’t booked. To try again, go back to your basket and pay with another card.',
      button: 'Go to your basket',
    },
    sample: { firstName: 'Sam', reference: 'BK-2026-074306', course: 'Emergency First Aid at Work', reason: 'The card was declined.' },
  },
  // M4-40 (plan M15): a payment that arrived when the booking could no longer be made, refunded in full at once
  'payment-refunded': {
    name: 'Payment refunded: booking not completed',
    audience: 'Learner',
    trigger: 'When a payment reaches us after its booking can no longer be made (its places taken while the payment went through, say) and is refunded in full (once per booking).',
    status: 'live',
    placeholders: ['firstName', 'reference', 'course', 'total', 'reason', 'refund'],
    link: (s, v) => `${s}/checkout/confirmation?payment=${encodeURIComponent(v.reference ?? '')}${v.view ? `&v=${v.view}` : ''}`,
    footer: 'You are receiving this because you booked a course on ReadTraining.',
    words: {
      subject: 'We’ve refunded your payment for {reference}',
      heading: 'Your payment has been refunded',
      body: 'Hi {firstName},\n\nWe couldn’t complete your booking {reference} for {course}. {reason}\n\nNothing is booked, so {refund} Card refunds usually take 5 to 10 working days to show on your statement.\n\nIf you’d still like to go, you can choose another date and book again.',
      button: 'View your booking',
    },
    sample: {
      firstName: 'Sam',
      reference: 'BK-2026-074306',
      course: 'Emergency First Aid at Work',
      total: '£183.90',
      reason: 'By the time your payment reached us, the places had been taken or the date was no longer available.',
      refund: 'we have refunded your payment of £183.90 in full to the card you paid with.',
    },
  },
  // M5-38: an order taken by phone with a payment link (a provider's New order, or our team's Book for a customer). Sent when the link
  // is made and each time it is resent; the button opens the pay page with its pay code. The booking box confirms the seller, the price
  // and the deadline in writing (a distance sale: Consumer Contracts Regulations reg. 16); the booking-confirmed email follows payment.
  'payment-link': {
    required: ['courses', 'deadline'],
    name: 'Payment link',
    audience: 'Learner',
    trigger: 'When a training provider or our team takes a booking by phone and sends a payment link, and again each time they resend it.',
    status: 'live',
    placeholders: ['firstName', 'reference', 'course', 'total', 'deadline', 'sender', 'courses'],
    link: (s, v) => `${s}/pay/${encodeURIComponent(v.reference ?? '')}?k=${v.code ?? ''}`,
    footer: 'You are receiving this because a booking was made for you on ReadTraining. If you didn’t ask for it, you can ignore this email: nothing is booked or charged unless you pay.',
    words: {
      subject: 'Pay for your booking {reference}',
      heading: 'Your booking is waiting for payment',
      body: 'Hi {firstName},\n\n{sender} has made a booking for you: {course}. To confirm it, pay {total} by {deadline}. Your places are held until then; after that the link ends and the places are released.\n\n{courses}\n\nYou pay on ReadTraining’s secure payment page, where you can read the provider’s terms and ours first. Your card details go straight to our payment provider, Stripe: nobody else sees them.',
      button: 'Pay now',
    },
    sample: { firstName: 'Sam', reference: 'BK-2026-074306', course: 'Emergency First Aid at Work', total: '£183.90', deadline: 'Tue 10 Nov 2026, 14:30', sender: 'Harbour Training Group', code: '', courses: 'Emergency First Aid at Work\nMon 16 Nov 2026, 09:30 to 16:30\nManchester Training Centre, 1 Deansgate, Manchester, M1 1AE\n1 place: Sam Taylor\nSold by Harbour Training Group, Manchester\n£183.90' },
  },
  'payment-link-reminder': {
    required: ['deadline'],
    name: 'Payment link reminder',
    audience: 'Learner',
    trigger: 'The morning before your link ends, while the booking is still waiting for payment (once for each link sent).',
    status: 'live',
    placeholders: ['firstName', 'reference', 'course', 'total', 'deadline', 'sender'],
    link: (s, v) => `${s}/pay/${encodeURIComponent(v.reference ?? '')}?k=${v.code ?? ''}`,
    footer: 'You are receiving this because a booking was made for you on ReadTraining. If you didn’t ask for it, you can ignore this email: nothing is booked or charged unless you pay.',
    words: {
      subject: 'Reminder: pay for {reference} by {deadline}',
      heading: 'Your booking is still waiting for payment',
      body: 'Hi {firstName},\n\nYour booking {reference} for {course} isn’t paid yet. Pay {total} by {deadline} to keep your places: after that the link ends and they are released.',
      button: 'Pay now',
    },
    sample: { firstName: 'Sam', reference: 'BK-2026-074306', course: 'Emergency First Aid at Work', total: '£183.90', deadline: 'Tue 10 Nov 2026, 14:30', sender: 'Harbour Training Group', code: '' },
  },
  // M5-43 (plan §5): a date the provider cancelled with bookings, or changed (dateEmails.mts). Each once per person, after the change
  'date-cancelled': {
    name: 'Course date cancelled (the person who booked)',
    audience: 'Learner',
    trigger: 'When a provider cancels a date with bookings, to the person who booked each one (sent once): the choice of a full refund or another date, with its last day.',
    status: 'live',
    // {cancelled}: "{provider} cancelled {course} on {date}", or "{course} on {date} was cancelled" when our staff cancelled it (never
    // said to be the provider's); {reason} the same way ("Their reason: …" or "The reason: …")
    placeholders: ['firstName', 'course', 'date', 'provider', 'cancelled', 'reason', 'reference', 'choose', 'action'],
    required: ['cancelled', 'choose'],
    // the button by case (dateEmails.mts): "Choose a refund or another date", "Choose another date" for a free booking, Contact us
    // without the choice secret, and none while a bank's dispute decides the money (no `action`)
    link: (s, v) => (!v.action ? '' : v.choice ? `${s}${v.choice}` : `${s}/contact-us`),
    footer: 'You are receiving this because you booked a course on ReadTraining.',
    words: {
      subject: 'Your course date was cancelled: {course}',
      heading: 'Your course date was cancelled',
      body: 'Hi {firstName},\n\n{cancelled} (booking {reference}).\n\n{reason}\n\n{choose}',
      button: '{action}',
    },
    sample: { firstName: 'Priya', course: 'Emergency First Aid at Work', date: 'Saturday 10 January 2027', provider: 'Harbour Training Group', cancelled: 'Harbour Training Group cancelled Emergency First Aid at Work on Saturday 10 January 2027', reason: 'Their reason: our tutor is ill.', reference: 'RT-2026-123456', choose: 'Choose a full refund of £120.00 or another date by Sunday 3 January 2027. If you don’t choose by then, we refund you in full.', action: 'Choose a refund or another date', choice: '/booking/choice/RT-2026-123456' },
  },
  'date-cancelled-learner': {
    name: 'Course date cancelled (a learner)',
    audience: 'Learner',
    trigger: 'When a provider cancels a date with bookings, to each learner on a booking who didn’t book it (sent once each). No money or link: the person who booked it chooses.',
    status: 'live',
    placeholders: ['firstName', 'course', 'date', 'provider', 'cancelled', 'buyer'],
    required: ['cancelled'],
    footer: 'You are receiving this because a place was booked for you on ReadTraining.',
    words: {
      subject: 'Your course date was cancelled: {course}',
      heading: 'Your course date was cancelled',
      body: 'Hi {firstName},\n\n{cancelled}. {buyer}, who booked your place, is choosing a full refund or another date, and has the details.\n\nIf your place moves to another date, we’ll send you new joining instructions.',
      button: '',
    },
    sample: { firstName: 'Sam', course: 'Emergency First Aid at Work', date: 'Saturday 10 January 2027', provider: 'Harbour Training Group', cancelled: 'Harbour Training Group cancelled Emergency First Aid at Work on Saturday 10 January 2027', buyer: 'Priya Shah' },
  },
  'payment-link-ended-date': {
    name: 'Payment link ended: the date was cancelled',
    audience: 'Learner',
    trigger: 'When a provider cancels a date while a payment link for it is waiting to be paid (sent once per link). Nothing has been charged.',
    status: 'live',
    placeholders: ['firstName', 'reference', 'course', 'date', 'sender'],
    footer: 'You are receiving this because a booking was made for you on ReadTraining.',
    words: {
      subject: 'Your payment link for {reference} has ended',
      heading: 'Your payment link has ended',
      body: 'Hi {firstName},\n\n{course} on {date} was cancelled, so the payment link for booking {reference} has ended. Nothing has been charged.\n\nIf you’d like another date, contact {sender}.',
      button: '',
    },
    sample: { firstName: 'Sam', reference: 'BK-2026-074306', course: 'Emergency First Aid at Work', date: 'Saturday 10 January 2027', sender: 'Harbour Training Group' },
  },
  // a booking on a cancelled date closed with nothing more given back: a free booking with no date chosen, or the bank's dispute lost
  // (outside review #2, #3), to the person who booked it, once
  // a refund the rules made, approved but not back yet (the journeys round, G1): how and when it reaches the buyer; once per refund
  'refund-started': {
    name: 'Refund started',
    audience: 'Learner',
    trigger: 'When a refund the rules made (after a provider cancelled a date) is approved but hasn’t reached the customer yet: how and when it comes back (sent once). "Refund done" follows.',
    status: 'live',
    placeholders: ['firstName', 'course', 'reference', 'amount', 'how'],
    required: ['how'],
    link: (s, v) => `${s}/account/bookings/${v.reference ?? ''}`,
    footer: 'You are receiving this because you booked a course on ReadTraining.',
    words: {
      subject: 'Your refund of {amount} has started: {reference}',
      heading: 'Your refund has started',
      body: 'Hi {firstName},\n\nWe’ve started your refund of {amount} for {course} ({reference}).\n\n{how}',
      button: 'View your booking',
    },
    sample: { firstName: 'Priya', course: 'Emergency First Aid at Work', reference: 'RT-2026-123456', amount: '£120.00', how: 'It goes back to the card or account you paid with, and usually arrives within 5 to 10 working days. We’ll email you when it’s on its way.' },
  },
  'booking-closed-date': {
    name: 'Booking closed after a cancelled date',
    audience: 'Learner',
    trigger: 'When a booking on a date the provider cancelled is closed with nothing more to pay back: a free booking with no other date chosen in time, or the bank decided a dispute for the customer (sent once).',
    status: 'live',
    placeholders: ['firstName', 'course', 'reference', 'why'],
    required: ['why'],
    footer: 'You are receiving this because you booked a course on ReadTraining.',
    words: {
      subject: 'Your booking is closed: {course}',
      heading: 'Your booking is closed',
      body: 'Hi {firstName},\n\nBooking {reference} for {course}: {why}\n\nIf you have any questions, contact us.',
      button: '',
    },
    sample: { firstName: 'Priya', course: 'Emergency First Aid at Work', reference: 'RT-2026-123456', why: 'The date was cancelled, and no other date was chosen in time, so your free place is cancelled.' },
  },
  'booking-moved': {
    name: 'Booking moved to another date',
    audience: 'Learner',
    trigger: 'When a booking on a cancelled date moves to another date (chosen by the person who booked it, or by our team for them), to the person who booked it (once per move).',
    status: 'live',
    placeholders: ['firstName', 'course', 'reference', 'date', 'refund', 'joining'],
    link: (s, v) => `${s}/account/bookings/${v.reference ?? ''}`,
    footer: 'You are receiving this because you booked a course on ReadTraining.',
    words: {
      subject: 'Your booking has moved: {course}',
      heading: 'Your booking has moved',
      // {joining}: "Each learner gets new joining instructions…" unless the order left joining instructions off (M5-40's tick)
      body: 'Hi {firstName},\n\nYour booking {reference} for {course} has moved to {date}.{refund}{joining}',
      button: 'View your booking',
    },
    sample: { firstName: 'Priya', course: 'Emergency First Aid at Work', reference: 'RT-2026-123456', date: 'Saturday 24 January 2027', refund: '', joining: ' Each learner gets new joining instructions for the new date.' },
  },
  'cohort-changed': {
    name: 'Course details changed',
    audience: 'Learner',
    trigger: 'When a provider changes the joining link or its notes on a date people have booked, to each learner on it (once per change). Days, times and venue stay as booked.',
    status: 'live',
    placeholders: ['firstName', 'course', 'date', 'changes'],
    required: ['changes'],
    footer: 'You are receiving this because a place was booked for you on ReadTraining.',
    words: {
      subject: 'The details for {course} have changed',
      heading: 'The details for your course have changed',
      body: 'Hi {firstName},\n\nThe details for {course} on {date} have changed:\n\n{changes}\n\nThe days, times and venue stay as they were.',
      button: '',
    },
    sample: { firstName: 'Sam', course: 'Emergency First Aid at Work', date: 'Saturday 10 January 2027', changes: 'The joining link is now https://zoom.us/j/123456789' },
  },
  'payment-link-ended': {
    name: 'Payment link ended',
    audience: 'Learner',
    trigger: 'When a payment link ends without being paid (once per booking).',
    status: 'live',
    placeholders: ['firstName', 'reference', 'course', 'deadline', 'sender'],
    footer: 'You are receiving this because a booking was made for you on ReadTraining.',
    words: {
      subject: 'Your payment link for {reference} has ended',
      heading: 'Your payment link has ended',
      body: 'Hi {firstName},\n\nYour booking {reference} for {course} wasn’t paid by {deadline}, so the link has ended and the places have been released. Nothing has been charged.\n\nIf you’d still like to go, contact {sender} and they can send you a new link.',
      button: '',
    },
    sample: { firstName: 'Sam', reference: 'BK-2026-074306', course: 'Emergency First Aid at Work', deadline: 'Tue 10 Nov 2026, 14:30', sender: 'Harbour Training Group' },
  },
  // decision B (the user, 23 Dec): the provider or our team cancelled a payment link before it was paid; a date's cancel has its own
  'payment-link-cancelled': {
    name: 'Payment link cancelled',
    audience: 'Learner',
    trigger: 'When the provider or ReadTraining cancels a payment link before it is paid (once per booking). Nothing has been charged. A link ended because its date was cancelled has its own email.',
    status: 'live',
    placeholders: ['firstName', 'reference', 'course', 'sender'],
    footer: 'You are receiving this because a booking was made for you on ReadTraining.',
    words: {
      subject: 'Your payment link for {reference} was cancelled',
      heading: 'Your payment link was cancelled',
      body: 'Hi {firstName},\n\nThis payment link was cancelled. Nothing was charged.\n\nContact {sender} if you still want a place on {course}.',
      button: '',
    },
    sample: { firstName: 'Sam', reference: 'BK-2026-074306', course: 'Emergency First Aid at Work', sender: 'Harbour Training Group' },
  },
  'course-reminder': {
    name: 'Course reminder',
    audience: 'Learner',
    // M5-44 (D6): sent by the daily job to each learner on a date starting within two days, once per learner and date, with the joining
    // email's details again (the days and times, the venue or joining link, the provider's notes); never when the order's joining tick is off
    trigger: 'About two days before a course date starts, to each learner on it (once per learner and date).',
    status: 'live',
    placeholders: ['firstName', 'course', 'provider', 'reference', 'sessions'],
    required: ['sessions'], // the boxes made in code (BLOCKS): the details can't be deleted
    footer: 'You are receiving this because a place was booked for you on ReadTraining.',
    words: {
      subject: 'Reminder: {course} starts soon',
      heading: 'Your course starts soon',
      body: 'Hi {firstName},\n\n{course} with {provider} starts soon. Here are the details again.\n\n{sessions}\n\nIf you can’t make it, contact {provider} as soon as you can.',
      button: '',
    },
    sample: { firstName: 'Sam', course: 'Emergency First Aid at Work', provider: 'Harbour Training Group', reference: 'BK-2026-074306', sessions: 'When\nSaturday 10 January 2027, 9:00am to 4:30pm\n\nWhere\nHarbour Training Centre\n12 Dock Street, Leith, EH6 6RE' },
  },
  // Our team's Cancel (OR-2, the user 21 Dec), to the buyer: {money} is worded in code by how the money comes back (nothing for a free
  // booking), never our team's reason (H1). {message}: a provider's words about a cancelled date (M5-43), empty until then.
  'booking-cancelled': {
    name: 'Booking cancelled',
    audience: 'Learner',
    trigger: 'When our team cancels a booking (sent once, to the person who booked it). Each other learner on it gets "Your place is cancelled".',
    status: 'live',
    placeholders: ['firstName', 'course', 'date', 'reference', 'money', 'message'],
    link: (s, v) => `${s}/account/bookings/${v.reference ?? ''}`,
    footer: 'You are receiving this because you booked a course on ReadTraining.',
    words: {
      subject: 'Booking cancelled: {course}',
      heading: 'Your booking is cancelled',
      body: 'Hi {firstName},\n\nYour booking {reference} for {course} ({date}) has been cancelled. {money}\n\n{message}\n\nIf you have any questions, contact us.',
      button: 'View your booking',
    },
    sample: { ...BOOKING, money: 'Your refund of £183.90 goes back to the card or account you paid with, and can take 5 to 10 working days to show.', message: '' },
  },
  'booking-place-cancelled': {
    name: 'Place cancelled (learner)',
    audience: 'Learner',
    trigger: 'When our team cancels a booking, to each learner on it who didn’t book it (sent once each). No money is mentioned: the person who booked it is told that.',
    status: 'live',
    placeholders: ['firstName', 'course', 'date', 'reference', 'buyer'],
    footer: 'You are receiving this because you were booked on a course on ReadTraining.',
    words: {
      subject: 'Your place is cancelled: {course}',
      heading: 'Your place is cancelled',
      body: 'Hi {firstName},\n\nYour place on {course} ({date}), booking {reference}, has been cancelled.\n\n{buyer}, who booked it, has the details.',
      button: '',
    },
    sample: { ...BOOKING, buyer: 'Sam Taylor' },
  },
  // The refund emails (M5-17): each sent once, after the change that calls for it, by admin/refundEmails.mts afterRefundChange. An
  // email shows only what its reader may read (H1): the learner's own reason, the provider's reply, our team's reason on a learner's
  // request; never an amount to the provider. {decision}, {update} and {where} are worded in code by what happened (the same words as
  // the learner's page for {where}); the words around them are editable here.
  'refund-request-received': {
    name: 'Refund request received',
    audience: 'Learner',
    trigger: 'When a learner asks for a refund from their account, or our team asks the provider for them. Sent once.',
    status: 'live',
    placeholders: ['firstName', 'course', 'reference', 'provider', 'reason', 'answerBy', 'intro'],
    required: ['intro'],
    link: (s, v) => `${s}/account/bookings/${v.reference ?? ''}`,
    footer: 'You are receiving this because a refund was asked for on your ReadTraining booking.',
    words: {
      subject: 'Your refund request for {reference}',
      heading: 'We have your refund request',
      body: 'Hi {firstName},\n\n{intro}\n\n- Course: {course}\n- Booking: {reference}\n- Reason: {reason}\n\n{provider} will answer by {answerBy}. We will email you as soon as they do.',
      button: 'View your booking',
    },
    sample: { ...BOOKING, reason: 'I can no longer attend because of a family emergency.', answerBy: 'Wed 23 Dec', intro: 'We have passed your refund request to Harbour Training Group.' },
  },
  'refund-requested': {
    name: 'Refund requested (provider)',
    audience: 'Provider',
    trigger: 'When a learner asks for a refund, or our team asks for them. Sent once, to the provider’s refund address (or the owner’s).',
    status: 'live',
    placeholders: ['firstName', 'provider', 'reference', 'course', 'date', 'learner', 'reason', 'answerBy'],
    link: (s, v) => `${s}/provider/requests?ref=${encodeURIComponent(v.reference ?? '')}`,
    footer: 'You are receiving this because this is the refund address of your provider account on ReadTraining.',
    words: {
      subject: 'Refund requested on {reference}',
      heading: 'A customer has asked for a refund',
      body: 'Hi {firstName},\n\n{learner} has asked for a refund of their booking {reference}.\n\n- Course: {course}\n- Date: {date}\n- Their reason: {reason}\n\nPlease accept it (all or part) or reject it, with a reply, by {answerBy}. If it isn’t answered by then, ReadTraining may decide it.',
      button: 'Answer the request',
    },
    sample: { ...PROVIDER, reference: 'RT-2026-074306', course: 'Emergency First Aid at Work', date: 'Mon, 9 Nov 2026', learner: 'Alex Morgan', reason: 'I can no longer attend because of a family emergency.', answerBy: 'Wed 23 Dec' },
  },
  'refund-decision': {
    name: 'Refund decision',
    audience: 'Learner',
    trigger: 'When the provider accepts or rejects a refund request, or ReadTraining approves or declines one it decided. Sent once for each decision.',
    status: 'live',
    placeholders: ['firstName', 'course', 'reference', 'provider', 'decision', 'message'],
    required: ['decision'],
    link: (s, v) => `${s}/account/bookings/${v.reference ?? ''}`,
    footer: 'You are receiving this because a refund was asked for on your ReadTraining booking.',
    words: {
      subject: 'An update on your refund request for {reference}',
      heading: 'An update on your refund request',
      body: 'Hi {firstName},\n\n{decision}\n\n{message}\n\n- Course: {course}\n- Booking: {reference}',
      button: 'View your booking',
    },
    sample: { ...BOOKING, decision: 'Harbour Training Group accepted your refund request (£183.90). ReadTraining is now processing it, and we will email you once it is on its way back.', message: '' },
  },
  'refund-update': {
    name: 'Refund update (provider)',
    audience: 'Provider',
    trigger: 'When ReadTraining decides a refund request instead of the provider, declines a refund the provider accepted, or refunds one of its bookings itself. Sent once, to the provider’s refund address (or the owner’s).',
    status: 'live',
    placeholders: ['firstName', 'provider', 'reference', 'course', 'update'],
    required: ['update'],
    link: (s, v) => `${s}/provider/orders/${encodeURIComponent(v.reference ?? '')}`,
    footer: 'You are receiving this because this is the refund address of your provider account on ReadTraining.',
    words: {
      subject: 'Refund update on {reference}',
      heading: 'A refund on one of your bookings',
      body: 'Hi {firstName},\n\n{update}\n\n- Course: {course}\n- Booking: {reference}\n\nThe booking’s order page shows where it stands.',
      button: 'Open the order',
    },
    sample: { ...PROVIDER, reference: 'RT-2026-074306', course: 'Emergency First Aid at Work', update: 'ReadTraining decided the refund request on RT-2026-074306 for you, as it wasn’t answered by Wed 23 Dec, and is refunding the customer.' },
  },
  'refund-done': {
    name: 'Refund done',
    audience: 'Learner',
    trigger: 'When a refund has gone back to the customer: Stripe has refunded it, it went to their wallet, or our team sent it by bank transfer. Sent once.',
    status: 'live',
    placeholders: ['firstName', 'course', 'reference', 'amount', 'where'],
    required: ['where'],
    link: (s, v) => `${s}/account/bookings/${v.reference ?? ''}`,
    footer: 'You are receiving this because you were refunded on a ReadTraining booking.',
    words: {
      subject: 'Your refund of {amount} for {reference}',
      heading: 'Your refund is on its way',
      body: 'Hi {firstName},\n\nYou have been refunded {amount} for {course} ({reference}).\n\n{where}',
      button: 'View your booking',
    },
    sample: { ...BOOKING, amount: '£183.90', where: 'It goes back to the card or account you paid with, and can take 5 to 10 working days to show.' },
  },
  // overdue refund requests (M5-18; Q1, Q2 the user, 19 Dec): the daily job's refundsOverdue step sends them, each once
  'refund-due-soon': {
    name: 'Refund request due soon (provider)',
    audience: 'Provider',
    trigger: 'On the working day before a refund request’s answer-by day (or on the day itself, if the email couldn’t go the day before), while it still waits for an answer. Sent once, to the provider’s refund address (or the owner’s).',
    status: 'live',
    placeholders: ['firstName', 'provider', 'reference', 'course', 'answerBy'],
    link: (s, v) => `${s}/provider/requests?ref=${encodeURIComponent(v.reference ?? '')}`,
    footer: 'You are receiving this because this is the refund address of your provider account on ReadTraining.',
    words: {
      subject: 'Refund request on {reference}: please answer by {answerBy}',
      heading: 'A refund request needs your answer',
      body: 'Hi {firstName},\n\nA customer’s refund request on {reference} ({course}) is still waiting for your answer. Please accept it (all or part) or reject it, with a reply, by {answerBy}.\n\nIf it isn’t answered by then, ReadTraining may decide it for you.',
      button: 'Answer the request',
    },
    sample: { ...PROVIDER, reference: 'RT-2026-074306', course: 'Emergency First Aid at Work', answerBy: 'Wed 23 Dec' },
  },
  'refund-overdue': {
    name: 'Refund request overdue (provider)',
    audience: 'Provider',
    trigger: 'Once a refund request’s answer-by day has passed and it still waits for the provider’s answer. Sent once, to the provider’s refund address (or the owner’s).',
    status: 'live',
    placeholders: ['firstName', 'provider', 'reference', 'course', 'answerBy'],
    link: (s, v) => `${s}/provider/requests?ref=${encodeURIComponent(v.reference ?? '')}`,
    footer: 'You are receiving this because this is the refund address of your provider account on ReadTraining.',
    words: {
      subject: 'Refund request on {reference} is past its answer-by day',
      heading: 'A refund request is overdue',
      body: 'Hi {firstName},\n\nThe refund request on {reference} ({course}) was due an answer by {answerBy}. ReadTraining may now decide it for you.\n\nIf you answer it now, before our team decides it, your answer still counts.',
      button: 'Answer the request',
    },
    sample: { ...PROVIDER, reference: 'RT-2026-074306', course: 'Emergency First Aid at Work', answerBy: 'Wed 23 Dec' },
  },
  'admin-refunds-overdue': {
    name: 'Overdue refunds (daily summary)',
    audience: 'Admin',
    trigger: 'Once a day, when at least one refund is overdue: a customer’s request past its provider’s answer-by day, one a provider accepted that our team hasn’t decided within 3 working days, or a refund approved to go back by bank transfer that hasn’t been marked sent within 5 working days. Sent to every admin who can approve refunds.',
    status: 'live',
    placeholders: ['firstName', 'count', 'oldest', 'days'],
    link: (s) => `${s}/admin/refunds`,
    footer: 'You are receiving this because you can approve refunds on ReadTraining.',
    words: {
      subject: '{count} overdue on Refunds',
      heading: 'Refunds are overdue',
      body: 'Hi {firstName},\n\n{count} overdue under Refunds, To decide or Refunding. The oldest is {oldest}, {days} over.\n\nEach one is a customer waiting for their money or an answer.',
      button: 'Open refunds to decide',
    },
    sample: { firstName: 'Alex', count: '3 refunds are', oldest: 'RT-2026-074306', days: '4 working days' },
  },
  'admin-refund-accepted': {
    name: 'Refund accepted by a provider',
    audience: 'Admin',
    trigger: 'When a provider accepts a learner’s refund request, so it waits for our team’s approval. Sent once, to every admin who can approve refunds.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'reference', 'course'],
    link: (s) => `${s}/admin/refunds`,
    footer: 'You are receiving this because you can approve refunds on ReadTraining.',
    words: {
      subject: '{provider} accepted a refund on {reference}',
      heading: 'A refund is waiting for approval',
      body: 'Hi {firstName},\n\n{provider} has accepted a refund request on {reference} ({course}). It is waiting for our team’s approval under Refunds, To decide.',
      button: 'Open refunds to decide',
    },
    sample: { firstName: 'Alex', provider: 'Harbour Training Group', reference: 'RT-2026-074306', course: 'Emergency First Aid at Work' },
  },
  'certificate-ready': {
    name: 'Certificate ready',
    audience: 'Learner',
    trigger: 'When the training provider uploads a learner’s certificate.',
    status: 'later',
    placeholders: ['firstName', 'course'],
    link: (s) => `${s}/account/learning`,
    footer: 'You are receiving this because you completed a course booked on ReadTraining.',
    words: {
      subject: 'Your certificate for {course} is ready',
      heading: 'Your certificate is ready',
      body: 'Hi {firstName},\n\nWell done on completing {course}. Your certificate is ready to download from your account.',
      button: 'Get your certificate',
    },
    sample: BOOKING,
  },
  'review-request': {
    name: 'Review request',
    audience: 'Learner',
    trigger: 'Three days after a course ends.',
    status: 'later',
    placeholders: ['firstName', 'course', 'provider'],
    link: (s) => `${s}/account/learning`,
    footer: 'You are receiving this because you completed a course booked on ReadTraining.',
    words: {
      subject: 'How was {course}?',
      heading: 'How was your course?',
      body: 'Hi {firstName},\n\nYou recently finished {course} with {provider}. A short review helps other learners choose the right course, and it takes less than a minute.',
      button: 'Leave a review',
    },
    sample: BOOKING,
  },
  // M4-39: one per provider per booking, to its order notice address (Settings › Emails; the owner's until one is saved).
  // {bookings} is made in code: each course with its date, places and learners' names (never the buyer's payment details).
  // team training enquiries (M5-31, modules/enquiries/emails.mts). None carries the person's name, contact details or message, and the two
  // sent to the person say nothing they typed: the form takes any address
  'enquiry-received': {
    name: 'Enquiry received',
    audience: 'Everyone',
    trigger: 'When someone sends a team training enquiry. Sent once, to the address they gave.',
    status: 'live',
    placeholders: ['reference', 'about', 'reply'],
    required: ['reply'],
    footer: 'You are receiving this because this address was given on an enquiry on ReadTraining. If it wasn’t you, you can ignore it.',
    words: {
      subject: 'We have your enquiry {reference}',
      heading: 'We have your enquiry',
      body: 'Hello,\n\nWe have received your enquiry {reference} about {about}.\n\n{reply}',
      button: '',
    },
    sample: { reference: 'EQ-2026-074306', about: 'Emergency First Aid at Work', reply: 'Harbour Training Group will reply to you by email or phone.' },
  },
  'enquiry-passed': {
    name: 'Enquiry passed to a provider',
    audience: 'Everyone',
    trigger: 'When our team passes a team training enquiry to a provider. Sent once, to the person who asked.',
    status: 'live',
    placeholders: ['reference', 'about', 'provider', 'reply'],
    required: ['reply'],
    footer: 'You are receiving this because this address was given on an enquiry on ReadTraining. If it wasn’t you, you can ignore it.',
    words: {
      subject: 'Your enquiry {reference} is with {provider}',
      heading: 'We have found you a provider',
      body: 'Hello,\n\nWe have passed your enquiry {reference} about {about} to {provider}.\n\n{reply}',
      button: '',
    },
    sample: { reference: 'EQ-2026-074306', about: 'Emergency First Aid at Work', provider: 'Harbour Training Group', reply: 'Harbour Training Group will reply to you by email or phone.' },
  },
  'new-enquiry': {
    name: 'New enquiry (provider)',
    audience: 'Provider',
    trigger: 'When someone asks about team training on one of the provider’s courses, or our team passes them an enquiry. Sent once, to the provider’s order address (or the owner’s).',
    status: 'live',
    placeholders: ['firstName', 'provider', 'reference', 'course', 'kind', 'people'],
    link: (s, v) => `${s}/provider/enquiries/${encodeURIComponent(v.reference ?? '')}`,
    footer: 'You are receiving this because this address gets {provider}’s booking notices on ReadTraining.',
    words: {
      subject: 'New enquiry: {course}',
      heading: 'You have a new enquiry',
      body: 'Hi {firstName},\n\nSomeone has asked {provider} about team training.\n\n- Course: {course}\n- They need: {kind}\n- People: {people}\n- Reference: {reference}\n\nTheir contact details and message are in your workspace. They are expecting a reply by email or phone.',
      button: 'Open the enquiry',
    },
    sample: { ...PROVIDER, reference: 'EQ-2026-074306', course: 'Emergency First Aid at Work', kind: 'Training at their workplace', people: '12' },
  },
  'admin-new-enquiry': {
    name: 'New enquiry for ReadTraining',
    audience: 'Admin',
    trigger: 'When someone sends an enquiry from a shared course page, the home page or the team quote page. Sent once, to every admin who can book for customers.',
    status: 'live',
    placeholders: ['firstName', 'reference', 'course', 'kind', 'people'],
    link: (s, v) => `${s}/admin/enquiries/${encodeURIComponent(v.reference ?? '')}`,
    footer: 'You are receiving this because you can book for customers on ReadTraining.',
    words: {
      subject: 'New enquiry {reference}: {course}',
      heading: 'A new enquiry is waiting',
      body: 'Hi {firstName},\n\nSomeone has asked about team training. They have been told ReadTraining replies within one working day.\n\n- About: {course}\n- They need: {kind}\n- People: {people}\n- Reference: {reference}\n\nReply to them, or pass it to a provider.',
      button: 'Open the enquiry',
    },
    sample: { firstName: 'Alex', reference: 'EQ-2026-074306', course: 'SIA Door Supervisor', kind: 'Training at their workplace', people: '12' },
  },
  'provider-new-booking': {
    required: ['bookings'], // the boxes made in code (BLOCKS): the receipt and details can't be deleted (QA review)
    name: 'New booking (provider)',
    audience: 'Provider',
    trigger: 'When a booking of the provider’s courses is paid, or our team books one (one email per booking, to its order notice address).',
    status: 'live',
    // `joining`: what the learners have been sent (a date our team hasn't set yet: theirs go when it is set)
    placeholders: ['firstName', 'provider', 'buyer', 'course', 'reference', 'bookings', 'joining'],
    link: (s) => `${s}/provider`,
    footer: 'You are receiving this because this address gets {provider}’s booking notices on ReadTraining.',
    words: {
      subject: 'New booking: {course}',
      heading: 'You have a new booking',
      body: 'Hi {firstName},\n\n{buyer} has booked with {provider} through ReadTraining. Booking reference: {reference}.\n\n{bookings}\n\n{joining}',
      button: 'Open your workspace',
    },
    sample: {
      firstName: 'Sam',
      provider: 'Harbour Training Group',
      buyer: 'Jordan Lee (Harbour Facilities Ltd)',
      course: 'Emergency First Aid at Work',
      reference: 'BK-2026-074306',
      joining: 'We have emailed each learner their joining instructions: the days and times, and the venue or the date’s joining link.',
      bookings: 'Emergency First Aid at Work (Course + first aid)\nMon 9 Nov 2026, 09:30 to 16:30\nManchester Training Centre, Manchester\n2 places: Sam Taylor, Alex Morgan\nPrice: £367.80 for 2 places\nOrder RT-2026-000123',
    },
  },
  // M5-27 (the user's Q2, 21 Dec: the owner and the finance roles): {how} is worded in code by how it was sent (a Stripe transfer to
  // the provider's Stripe account, or our bank transfer), with the day; sent once per person, after the payout is marked sent
  'payout-sent': {
    name: 'Payout sent',
    audience: 'Provider',
    trigger: 'When a payout is sent to the provider (a Stripe transfer, or our bank transfer marked sent), to the owner and the members who see money (once each).',
    status: 'live',
    placeholders: ['firstName', 'provider', 'total', 'reference', 'how'],
    required: ['how'],
    link: (s, v) => `${s}/provider/payouts/${encodeURIComponent(v.reference ?? '')}`,
    footer: 'You are receiving this because you see the money of {provider} on ReadTraining.',
    words: {
      subject: 'Payout {reference}: {total} sent',
      heading: 'Your payout is on its way',
      body: 'Hi {firstName},\n\n{how}\n\nThe payout’s page shows every booking it covers.',
      button: 'View the payout',
    },
    sample: { ...PROVIDER, total: '£4,812.40', reference: 'PO-2026-11', how: 'We sent £4,812.40 to your Stripe account on Tuesday 29 December (payout PO-2026-11). Stripe pays it into your bank on your Stripe payout schedule.' },
  },
  'provider-team-invite': {
    name: 'Provider team invite',
    audience: 'Provider',
    trigger: 'When a provider’s owner or admin invites someone to their team (Team › Invite, or Resend invite).',
    status: 'live',
    placeholders: ['firstName', 'invitedBy', 'provider', 'role', 'hours'],
    // the personal, single-use link to join (made when the email is sent)
    link: (s, v) => v.link || `${s}/provider/join`,
    footer: 'You are receiving this because {invitedBy} invited you to {provider} on ReadTraining.',
    words: {
      subject: '{invitedBy} invited you to {provider} on ReadTraining',
      heading: 'Join {provider} on ReadTraining',
      body: 'Hi {firstName},\n\n{invitedBy} has invited you to join {provider} on ReadTraining as {role}.\n\nThe link works once and expires in {hours} hours. If it has expired, ask {invitedBy} to send you a new invite.\n\nIf you weren’t expecting this email, you can ignore it.',
      button: 'Join {provider}',
    },
    sample: { firstName: '', invitedBy: 'Alex Morgan', provider: 'Harbour Training Group', role: 'Tutor', hours: '24' },
  },
  'admin-invite': {
    name: 'Admin invite',
    audience: 'Admin',
    trigger: 'When someone without a ReadTraining account is invited to the admin team (Admin › Team, or the first super admin).',
    status: 'live',
    placeholders: ['firstName', 'invitedBy', 'role', 'hours'],
    // the personal, single-use link to set a password (made when the email is sent)
    link: (s, v) => v.link || `${s}/admin/login`,
    footer: 'You are receiving this because you were invited to the ReadTraining admin team.',
    words: {
      subject: 'You’re invited to the ReadTraining admin',
      heading: 'Join the ReadTraining admin team',
      body: 'Hi {firstName},\n\n{invitedBy} has invited you to the ReadTraining admin panel as a {role} admin.\n\nSet your password to finish. The link works once and expires in {hours} hours. If it has expired, ask {invitedBy} to send you a new invite.\n\nIf you weren’t expecting this email, you can ignore it.',
      button: 'Set your password',
    },
    sample: { firstName: '', invitedBy: 'Alex Morgan', role: 'Support', hours: '24' },
  },
  'admin-added': {
    name: 'Added to the admin team',
    audience: 'Admin',
    trigger: 'When someone who already has a ReadTraining account is added to the admin team.',
    status: 'live',
    placeholders: ['firstName', 'invitedBy', 'role'],
    link: (s) => `${s}/admin/login`,
    footer: 'You are receiving this because you were added to the ReadTraining admin team.',
    words: {
      subject: 'You’ve been added to the ReadTraining admin team',
      heading: 'Welcome to the admin team',
      body: 'Hi {firstName},\n\n{invitedBy} has added you to the ReadTraining admin panel as a {role} admin.\n\nSign in at the admin sign-in page with your usual ReadTraining email and password.\n\nIf you weren’t expecting this email, please reply and let us know.',
      button: 'Go to the admin sign-in',
    },
    sample: { firstName: 'Sam', invitedBy: 'Alex Morgan', role: 'Finance' },
  },
  'admin-role-changed': {
    name: 'Admin role changed',
    audience: 'Admin',
    trigger: 'When another admin changes someone’s admin role, switches or refund limit.',
    status: 'live',
    placeholders: ['firstName', 'changedBy', 'role'],
    link: (s) => `${s}/admin`,
    footer: 'You are receiving this because you are on the ReadTraining admin team.',
    words: {
      subject: 'Your ReadTraining admin access has changed',
      heading: 'Your admin access has changed',
      body: 'Hi {firstName},\n\n{changedBy} has changed your access to the ReadTraining admin panel. Your role is now {role}.\n\nIf you weren’t expecting this, please reply and let us know.',
      button: 'Open the admin panel',
    },
    sample: { firstName: 'Sam', changedBy: 'Alex Morgan', role: 'Support' },
  },
  'admin-access-removed': {
    name: 'Admin access removed',
    audience: 'Admin',
    trigger: 'When another admin removes someone from the admin team.',
    status: 'live',
    placeholders: ['firstName', 'changedBy'],
    footer: 'You are receiving this because you were on the ReadTraining admin team.',
    words: {
      subject: 'Your ReadTraining admin access has been removed',
      heading: 'Your admin access has been removed',
      body: 'Hi {firstName},\n\n{changedBy} has removed your access to the ReadTraining admin panel, so you can no longer sign in to it.\n\nIf you think this is a mistake, please reply to this email.',
      button: '',
    },
    sample: { firstName: 'Sam', changedBy: 'Alex Morgan' },
  },
  'admin-new-provider': {
    name: 'New provider application',
    audience: 'Admin',
    trigger: 'When someone applies to become a provider. Sent to every admin who can approve.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'applicant'],
    link: (s, v) => `${s}/admin/providers/${v.slug ?? ''}`,
    footer: 'You are receiving this because you can approve providers and courses on ReadTraining.',
    words: {
      subject: 'New provider application: {provider}',
      heading: 'A new provider has applied',
      body: 'Hi {firstName},\n\n{applicant} has applied to list {provider} on ReadTraining. The application is waiting for a decision.',
      button: 'Review the application',
    },
    sample: { firstName: 'Alex', provider: 'Harbour Training Group', applicant: 'Sam Taylor (sam@harbourtraining.co.uk)', slug: 'harbour-training-group' },
  },
  'admin-provider-updated': {
    name: 'Provider application updated',
    audience: 'Admin',
    trigger: 'When a provider applies again after not being approved, or says they have made the changes asked for. Sent to every admin who can approve.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'applicant', 'message'],
    link: (s, v) => `${s}/admin/providers/${v.slug ?? ''}`,
    footer: 'You are receiving this because you can approve providers and courses on ReadTraining.',
    words: {
      subject: '{provider} has updated their application',
      heading: 'An application is ready to look at again',
      body: 'Hi {firstName},\n\n{applicant} has updated the application for {provider}, and it is waiting for a decision again.\n\n{message}',
      button: 'Review the application',
    },
    sample: { firstName: 'Alex', provider: 'Harbour Training Group', applicant: 'Sam Taylor (sam@harbourtraining.co.uk)', slug: 'harbour-training-group', message: 'We have added our company number and uploaded our insurance certificate.' },
  },
  'admin-new-course': {
    name: 'New course to review',
    audience: 'Admin',
    trigger: 'When a provider sends a course for approval. Sent to every admin who can approve.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'course'],
    link: (s, v) => `${s}/admin/catalogue/${v.courseId ?? ''}`,
    footer: 'You are receiving this because you can approve providers and courses on ReadTraining.',
    words: {
      subject: 'New course to review: {course}',
      heading: 'A course is waiting for approval',
      body: 'Hi {firstName},\n\n{provider} has sent {course} for approval. It is waiting for a decision.',
      button: 'Review the course',
    },
    sample: { firstName: 'Alex', provider: 'Harbour Training Group', course: 'Emergency First Aid at Work', courseId: '1000' },
  },
  'closure-received': {
    name: 'Account closure request received',
    audience: 'Learner',
    trigger: 'When a person asks to close their account in Account settings.',
    status: 'live',
    placeholders: ['firstName', 'date'],
    link: (s) => `${s}/account/settings`,
    footer: 'You are receiving this because you asked to close your ReadTraining account.',
    words: {
      subject: 'We’ve received your request to close your account',
      heading: 'Your request is with our team',
      body: 'Hi {firstName},\n\nWe received your request to close your ReadTraining account on {date}. Our team will close it and delete your personal details within one month, and email you when it is done.\n\nWe keep the booking and payment records the law asks us to keep, without your login.\n\nChanged your mind? You can withdraw the request in your account settings until then.',
      button: 'Open account settings',
    },
    sample: { ...PERSON, date: '3 November 2026' },
  },
  'password-added': {
    name: 'Password added',
    audience: 'Learner',
    trigger: 'When someone who signs in with Google or Facebook adds a password in Account settings.',
    status: 'live',
    placeholders: ['firstName'],
    link: (s) => `${s}/contact-us`,
    footer: 'You are receiving this because a password was added to your ReadTraining account.',
    words: {
      subject: 'A password was added to your ReadTraining account',
      heading: 'You can now log in with a password',
      body: 'Hi {firstName},\n\nA password was just added to your ReadTraining account, so you can now also log in with your email address and that password.\n\nIf this wasn’t you, contact us straight away.',
      button: 'Contact us',
    },
    sample: { ...PERSON },
  },
  'booking-set-password': {
    name: 'Set your password (booking)',
    audience: 'Learner',
    trigger: 'When someone who booked without signing in presses “Set your password” on their booking’s page.',
    status: 'live',
    placeholders: ['firstName', 'reference', 'hours'],
    // the personal, single-use sign-in link (made when the email is sent); it opens Account settings › Password
    link: (s, v) => v.link || `${s}/login`,
    footer: 'You are receiving this because you booked a course on ReadTraining and asked to set a password.',
    words: {
      subject: 'Set your ReadTraining password',
      heading: 'Set a password for your account',
      body: 'Hi {firstName},\n\nWe saved your booking {reference} to a ReadTraining account for this email address. Set a password to log in and see your bookings.\n\nThe link works once and expires in {hours} hours. If it has expired, open your booking’s page and ask for a new one.\n\nIf you didn’t book with us, you can ignore this email.',
      button: 'Set your password',
    },
    sample: { ...PERSON, reference: 'BK-2026-123456', hours: '24' },
  },
  'closure-done': {
    name: 'Account closed',
    audience: 'Learner',
    trigger: 'When an admin closes an account the person asked to close (Admin › Closure requests).',
    status: 'live',
    placeholders: ['firstName'],
    footer: 'You are receiving this because you asked us to close your ReadTraining account.',
    words: {
      subject: 'Your ReadTraining account has been closed',
      heading: 'Your account is closed',
      body: 'Hi {firstName},\n\nAs you asked, we have closed your ReadTraining account and deleted your personal details. You can no longer sign in with it.\n\nWe keep the booking and payment records the law asks us to keep, without your login.\n\nYou are welcome to create a new account at any time.',
      button: '',
    },
    sample: { ...PERSON },
  },
  'admin-closure-request': {
    name: 'Account closure request',
    audience: 'Admin',
    trigger: 'When a person asks to close their account. Sent to every admin who can suspend accounts.',
    status: 'live',
    placeholders: ['firstName', 'person', 'date', 'reason'],
    link: (s, v) => `${s}/admin/learners/${v.userId ?? ''}`,
    footer: 'You are receiving this because you can suspend accounts on ReadTraining.',
    words: {
      subject: '{person} has asked to close their account',
      heading: 'An account closure request is waiting',
      body: 'Hi {firstName},\n\n{person} asked on {date} to close their account and delete their personal data. Under UK GDPR this has to be done within one month.\n\n{reason}',
      button: 'Open their account',
    },
    sample: { firstName: 'Alex', person: 'Sam Taylor (sam@example.com)', date: '3 November 2026', reason: 'Their reason: I no longer need the account.', userId: '00000000-0000-0000-0000-000000000000' },
  },
  'admin-course-change': {
    name: 'Course change to review',
    audience: 'Admin',
    trigger: 'When a provider changes the wording of a live or paused course (once per change, however many times they save it). Sent to every admin who can approve.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'course'],
    link: (s, v) => `${s}/admin/catalogue/${v.courseId ?? ''}`,
    footer: 'You are receiving this because you can approve providers and courses on ReadTraining.',
    words: {
      subject: '{provider} has changed {course}',
      heading: 'A change to a published course is waiting',
      body: 'Hi {firstName},\n\n{provider} has changed {course}. The course keeps its current version until the change is approved.',
      button: 'Review the change',
    },
    sample: { firstName: 'Alex', provider: 'Harbour Training Group', course: 'Emergency First Aid at Work', courseId: '1000' },
  },
  'admin-provider-renamed': {
    name: 'Provider renamed',
    audience: 'Admin',
    trigger: 'When an approved provider changes its name. Sent to every admin who can approve.',
    status: 'live',
    placeholders: ['firstName', 'from', 'to', 'renamedBy', 'date'],
    link: (s, v) => `${s}/admin/providers/${v.slug ?? ''}`,
    footer: 'You are receiving this because you can approve providers and courses on ReadTraining.',
    words: {
      subject: '{from} is now called {to}',
      heading: 'A provider has changed its name',
      body: 'Hi {firstName},\n\n{from} has changed its name to {to}. Learners see the new name on its profile and courses straight away.\n\n- Changed by: {renamedBy}\n- When: {date}\n\nIf the new name could mislead learners, ask the provider to change it, or suspend the account.',
      button: 'Open the provider',
    },
    sample: { firstName: 'Alex', from: 'Harbour Training Group', to: 'Harbour Safety Training', renamedBy: 'Sam Taylor (sam@harbourtraining.co.uk)', date: '26 November 2026 at 14:05', slug: 'harbour-training-group' },
  },
  'admin-course-deleted': {
    name: 'Live course deleted',
    audience: 'Admin',
    trigger: 'When a provider deletes a course that has been live (only possible while nobody has booked or reviewed it). Sent to every admin who can approve.',
    status: 'live',
    placeholders: ['firstName', 'provider', 'course', 'deletedBy', 'date'],
    link: (s, v) => `${s}/admin/providers/${v.slug ?? ''}`,
    footer: 'You are receiving this because you can approve providers and courses on ReadTraining.',
    words: {
      subject: '{provider} has deleted {course}',
      heading: 'A live course has been deleted',
      body: 'Hi {firstName},\n\n{provider} has deleted {course}. The course had been live on ReadTraining and is now removed from the site, with its dates and pictures.\n\n- Deleted by: {deletedBy}\n- When: {date}\n\nNobody had booked or reviewed the course, so no learner is affected. There is nothing you need to do: this email is for your records.',
      button: 'Open the provider',
    },
    sample: { firstName: 'Alex', provider: 'Harbour Training Group', course: 'Emergency First Aid at Work', deletedBy: 'Sam Taylor (sam@harbourtraining.co.uk)', date: '16 November 2026 at 14:05', slug: 'harbour-training-group' },
  },
  // M5-38, decision G: a customer opened a payment link whose booking can no longer be made (the course paused, the provider suspended,
  // the date cancelled or changed). Once per booking, to every admin who can book for customers.
  'admin-link-blocked': {
    name: 'A payment link can’t be paid',
    audience: 'Admin',
    trigger: 'When a customer opens a payment link whose booking can no longer be made: the course paused, the provider suspended, or the date cancelled or changed. Once per booking.',
    status: 'live',
    placeholders: ['firstName', 'reference', 'course', 'provider', 'reason', 'sender'],
    link: (s, v) => `${s}/admin/orders?q=${encodeURIComponent(v.reference ?? '')}`,
    footer: 'You are receiving this because you can book for customers on ReadTraining.',
    words: {
      subject: 'A payment link can’t be paid: {reference}',
      heading: 'A customer can’t pay their payment link',
      body: 'Hi {firstName},\n\nA customer opened the payment link for booking {reference} ({course} with {provider}), but it can’t be paid: {reason}\n\nThe customer was told to contact {sender}. Nothing has been charged, and the places are released when the link ends. Cancel the booking, or ask the provider to sort out the date.',
      button: 'Open the booking',
    },
    sample: { firstName: 'Alex', reference: 'BK-2026-074306', course: 'Emergency First Aid at Work', provider: 'Harbour Training Group', reason: 'This date has been cancelled.', sender: 'Harbour Training Group' },
  },
  // M5-38, decision 3: our team's payment link stopped taking cards after five were refused (a provider's own link tells its team by the
  // bell). Once per round of refusals, to every admin who can book for customers.
  'admin-link-declined': {
    name: 'A payment link stopped taking cards',
    audience: 'Admin',
    trigger: 'When five cards are refused on a payment link our team sent. The booking stays held until its link ends; resend it for the customer to try again.',
    status: 'live',
    placeholders: ['firstName', 'reference', 'course', 'deadline'],
    link: (s, v) => `${s}/admin/orders?q=${encodeURIComponent(v.reference ?? '')}`,
    footer: 'You are receiving this because you can book for customers on ReadTraining.',
    words: {
      subject: 'Payment link {reference} stopped taking cards',
      heading: 'A payment link stopped taking cards',
      body: 'Hi {firstName},\n\nFive cards were refused on the payment link for booking {reference} ({course}), so it has stopped taking cards. The places stay held until {deadline}.\n\nCheck with the customer, then resend the link for them to try again, or cancel the booking.',
      button: 'Open the booking',
    },
    sample: { firstName: 'Alex', reference: 'BK-2026-074306', course: 'Emergency First Aid at Work', deadline: 'Tue 10 Nov 2026, 14:30' },
  },
  'admin-refund-failed': {
    name: 'Refund failed at Stripe',
    audience: 'Admin',
    trigger: 'When Stripe says a refund we sent has failed (for example an expired card), so the customer hasn’t been paid back. Sent once, to every admin who can approve refunds.',
    status: 'live',
    placeholders: ['firstName', 'ref', 'provider', 'amount', 'reason'],
    link: (s) => `${s}/admin/refunds?tab=failed`,
    footer: 'You are receiving this because you can approve refunds on ReadTraining.',
    words: {
      subject: 'A refund of {amount} on {ref} failed',
      heading: 'A refund failed at Stripe',
      body: 'Hi {firstName},\n\nStripe couldn’t refund {amount} on booking {ref} ({provider}): {reason}.\n\nThe booking is already refunded in our books, so the customer is still owed the money. Open the refund to try again, or pay it back another way and record how.',
      button: 'Open failed refunds',
    },
    sample: { firstName: 'Alex', ref: 'RT-2026-123456', provider: 'Harbour Training Group', amount: '£120.00', reason: 'the card has expired or was cancelled' },
  },
  // The admins' alerts kept by an Important log line (OR-1, OR-4: the user 21 Dec), each once per Stripe refund
  // The dispute emails (M5-20; brief step 9; the user's Q2 and Q3, 21 Dec): sent once each, after the change, by admin/disputeEmails.mts.
  // No amount (the booking-notice rule). {evidence} and {money} are worded in code: our evidence date and how to send it (none when the
  // booking was already refunded), and what the dispute means for the provider's earning (lib/disputeMoney.mts, the list's words too).
  'dispute-opened': {
    name: 'Payment disputed (provider)',
    audience: 'Provider',
    trigger: 'When a customer disputes a booking’s payment with their bank, through Stripe or reported to our team (sent once per booking, to the provider’s dispute address).',
    status: 'live',
    placeholders: ['firstName', 'provider', 'reference', 'course', 'reason', 'evidence', 'money'],
    required: ['evidence', 'money'],
    link: (s, v) => `${s}/provider/orders/${encodeURIComponent(v.reference ?? '')}`,
    footer: 'You are receiving this because this is your provider account’s address for disputes on ReadTraining.',
    words: {
      subject: 'A payment was disputed: {reference}',
      heading: 'A customer disputed a payment',
      body: 'Hi {firstName},\n\nThe customer who booked {course} ({reference}) has disputed the payment with their bank. The bank’s reason: {reason}.\n\n{evidence}\n\n{money}',
      button: 'View the booking',
    },
    sample: { firstName: 'Sam', provider: 'Harbour Training Group', reference: 'RT-2026-123456', course: 'SIA Door Supervisor', reason: 'course not received',
      evidence: 'Please send us your evidence by Monday 4 January: email info@readtraining.co.uk with RT-2026-123456 in the subject. Helpful evidence: your terms as the customer accepted them, attendance or completion records, and your messages with the customer. We send it to the bank for you.',
      money: 'This booking’s earning is held until the bank decides.' },
  },
  'dispute-closed': {
    name: 'Dispute decided (provider)',
    audience: 'Provider',
    trigger: 'When the customer’s bank decides a dispute, won or lost (sent once per outcome, to the provider’s dispute address).',
    status: 'live',
    placeholders: ['firstName', 'provider', 'reference', 'course', 'outcome', 'money'],
    required: ['outcome', 'money'],
    link: (s, v) => `${s}/provider/orders/${encodeURIComponent(v.reference ?? '')}`,
    footer: 'You are receiving this because this is your provider account’s address for disputes on ReadTraining.',
    words: {
      subject: 'Dispute decided: {reference}',
      heading: 'The bank has decided the dispute',
      body: 'Hi {firstName},\n\nThe dispute on {course} ({reference}) is closed: {outcome}.\n\n{money}',
      button: 'View the booking',
    },
    sample: { firstName: 'Sam', provider: 'Harbour Training Group', reference: 'RT-2026-123456', course: 'SIA Door Supervisor', outcome: 'the bank decided in your favour', money: 'Not affected: your earning stands.' },
  },
  // Stripe says the bank ruled for us on a dispute our team had already marked lost (review of Phase 4, #4): no automatic change
  // Stripe reported a dispute on bookings our team had already marked lost by hand (the user, 22 Dec): check the amounts in Stripe
  'admin-dispute-already-lost': {
    name: 'Stripe dispute on a booking already marked lost',
    audience: 'Admin',
    trigger: 'When Stripe reports a dispute on bookings our team had already marked as lost by hand (sent once per Stripe dispute), to every admin who handles disputes.',
    status: 'live',
    placeholders: ['firstName', 'stripe', 'refs'],
    link: (s) => `${s}/admin/disputes?tab=lost`,
    footer: 'You are receiving this because you handle disputes on ReadTraining.',
    words: {
      subject: 'Stripe dispute {stripe} on bookings already marked lost',
      heading: 'A dispute we had already marked lost',
      body: 'Hi {firstName},\n\nStripe reports dispute {stripe} on {refs}, which our team had already marked lost.\n\nNothing has been changed automatically. Check the amounts in Stripe, and correct the provider’s balance with an adjustment if they differ.',
      button: 'Open disputes',
    },
    sample: { firstName: 'Alex', stripe: 'dp_1AbC', refs: 'RT-2026-123456' },
  },
  'admin-dispute-won-after-lost': {
    name: 'Dispute won after we marked it lost',
    audience: 'Admin',
    trigger: 'When Stripe says the bank ruled for us on a dispute our team had already marked as lost (sent once), to every admin who handles disputes.',
    status: 'live',
    placeholders: ['firstName', 'ref', 'amount'],
    link: (s) => `${s}/admin/disputes?tab=lost`,
    footer: 'You are receiving this because you handle disputes on ReadTraining.',
    words: {
      subject: 'Stripe says we won the dispute on {ref}',
      heading: 'A dispute we marked lost was won',
      body: 'Hi {firstName},\n\nStripe says the bank ruled for us on {ref}. We had marked it lost, and reversed {amount} from the provider’s earning then.\n\nNothing has been changed automatically. Correct it with an adjustment on the provider’s balance, and note why.',
      button: 'Open disputes',
    },
    sample: { firstName: 'Alex', ref: 'RT-2026-123456', amount: '£150.00' },
  },
  'admin-dispute-opened': {
    name: 'Stripe dispute opened',
    audience: 'Admin',
    trigger: 'When Stripe tells us a customer disputed a payment (once per dispute), to every admin who handles disputes. The provider is asked for evidence separately.',
    status: 'live',
    placeholders: ['firstName', 'payment', 'amount', 'reason', 'due', 'provider', 'stripeUrl'],
    link: (_s, v) => v.stripeUrl ?? '',
    footer: 'You are receiving this because you handle disputes on ReadTraining.',
    words: {
      subject: 'Dispute opened: {amount} on {payment}',
      heading: 'A payment was disputed',
      body: 'Hi {firstName},\n\nA customer disputed {amount} on payment {payment} ({provider}). The bank’s reason: {reason}.\n\nStripe needs our evidence by {due}. The provider has been asked to send theirs to info@readtraining.co.uk; submit it in Stripe’s dashboard.',
      button: 'Open the dispute in Stripe',
    },
    sample: { firstName: 'Alex', payment: 'BK-2026-123456', amount: '£149.00', reason: 'course not received', due: 'Thursday 7 January', provider: 'Harbour Training Group', stripeUrl: 'https://dashboard.stripe.com/test/disputes/dp_123' },
  },
  // The month's payout run drafted (M5-26): to the admins with the payouts switch, once per period, whoever made it
  'admin-payout-run-ready': {
    name: 'Payout run ready',
    audience: 'Admin',
    trigger: 'When the month’s payout run is made (by the daily job on the payout day, or by an admin on or after it). Sent once per month, to every admin with the payouts switch.',
    status: 'live',
    placeholders: ['firstName', 'upTo', 'summary'],
    link: (s) => `${s}/admin/payouts`,
    footer: 'You are receiving this because you handle payouts on ReadTraining.',
    words: {
      subject: 'Payouts up to {upTo} are ready',
      heading: 'The payout run is ready',
      body: 'Hi {firstName},\n\nThe payout run for courses delivered up to {upTo} has been made. {summary}\n\nNothing is sent until a second admin approves each payout.',
      button: 'Open payouts',
    },
    sample: { firstName: 'Alex', upTo: '30 November 2026', summary: '12 payouts worth £8,420.50, 1 held, ready for a second admin to approve and send.' },
  },
  'admin-refund-paid-twice': {
    name: 'Customer paid twice',
    audience: 'Admin',
    trigger: 'When Stripe refunds a refund after our team marked it paid back another way, so the customer has been paid twice. Sent once, to every admin who can approve refunds.',
    status: 'live',
    placeholders: ['firstName', 'ref', 'provider', 'amount'],
    link: (s) => `${s}/admin/refunds?tab=done`,
    footer: 'You are receiving this because you can approve refunds on ReadTraining.',
    words: {
      subject: 'Paid twice: {amount} on {ref}',
      heading: 'A customer has been paid twice',
      body: 'Hi {firstName},\n\nStripe refunded {amount} on booking {ref} ({provider}) after our team had already paid it back another way. The customer has been paid twice.\n\nContact them to recover it, and note what was agreed.',
      button: 'Open refunds',
    },
    sample: { firstName: 'Alex', ref: 'RT-2026-123456', provider: 'Harbour Training Group', amount: '£120.00' },
  },
  'admin-refund-check': {
    name: 'Refund on hold: check first',
    audience: 'Admin',
    trigger: 'When our team marks a dispute recorded by hand as lost while a refund on the same booking is waiting to go back to the card: the refund is held, and every admin who can approve refunds is asked to check first. Sent once.',
    status: 'live',
    placeholders: ['firstName', 'ref', 'provider', 'amount', 'reason'],
    link: (s) => `${s}/admin/refunds?tab=failed`,
    footer: 'You are receiving this because you can approve refunds on ReadTraining.',
    words: {
      subject: 'Check before paying: the {amount} refund on {ref}',
      heading: 'A refund is on hold',
      body: 'Hi {firstName},\n\nThe bank’s claim on {ref} ({provider}) was lost. Check whether it covered this {amount} refund before paying.\n\nIf the bank’s claim covered it, mark it paid back another way and say so. If it didn’t, send it.',
      button: 'Open failed refunds',
    },
    sample: { firstName: 'Alex', ref: 'RT-2026-123456', provider: 'Harbour Training Group', amount: '£120.00', reason: '' },
  },
  'admin-late-refund-failed': {
    name: 'Refund failed: booking not made',
    audience: 'Admin',
    trigger: 'When Stripe fails the refund of a payment for a booking that couldn’t be made (it reached us late), so the customer has no booking and no money back. Sent once, to every admin who can approve refunds.',
    status: 'live',
    placeholders: ['firstName', 'ref', 'amount', 'reason', 'what'],
    link: (s) => `${s}/admin/refunds?tab=failed`,
    footer: 'You are receiving this because you can approve refunds on ReadTraining.',
    words: {
      subject: 'A refund of {amount} on {ref} failed',
      heading: 'A refund failed at Stripe',
      body: 'Hi {firstName},\n\nStripe couldn’t refund {amount} for {what} ({ref}): {reason}.\n\nThe customer has no booking and hasn’t been paid back. Pay it back another way, then mark it in Failed refunds with how you paid.',
      button: 'Open failed refunds',
    },
    sample: { firstName: 'Alex', ref: 'BK-2026-123456', amount: '£120.00', reason: 'the card has expired or was cancelled', what: 'a booking that couldn’t be made' },
  },
  'auth-confirm': {
    name: 'Confirm your email',
    audience: 'Everyone',
    trigger: 'When someone signs up. Sent by the sign-in service.',
    status: 'auth',
    placeholders: [],
    footer: '',
    words: { subject: 'Confirm your email address', heading: '', body: '', button: '' },
    sample: {},
  },
  'auth-reset': {
    name: 'Reset your password',
    audience: 'Everyone',
    trigger: 'When someone asks to reset their password. Sent by the sign-in service.',
    status: 'auth',
    placeholders: [],
    footer: '',
    words: { subject: 'Reset your ReadTraining password', heading: '', body: '', button: '' },
    sample: {},
  },
  'auth-email-change': {
    name: 'Confirm a new email address',
    audience: 'Everyone',
    trigger: 'When someone changes their email address. Sent by the sign-in service.',
    status: 'auth',
    placeholders: [],
    footer: '',
    words: { subject: 'Confirm your new email address', heading: '', body: '', button: '' },
    sample: {},
  },
}

export const EMAIL_KEY = /^email:([a-z-]+)$/
export const editableTemplate = (key: string) => {
  const t = TEMPLATES[key]
  return t && t.status !== 'auth' ? t : null
}

const PLACEHOLDER = /\{([a-zA-Z]+)\}/g
// A paragraph that is only one of these placeholders is made in code, not words, and is left out when it is empty: `boxes`, items
// separated by a blank line, each in a box with its first line in bold (a booking's courses and payment, a date's days and place);
// `paragraph`, a sentence that only some readers get (the receipt's "Set your password" note).
const BLOCKS: Record<string, 'boxes' | 'paragraph'> = { courses: 'boxes', payment: 'boxes', bookings: 'boxes', sessions: 'boxes', account: 'paragraph' }
const blockOf = (b: string) => (/^\{[a-zA-Z]+\}$/.test(b) ? BLOCKS[b.slice(1, -1)] : undefined)
const boxes = (value: string) =>
  value
    .split(/\n\s*\n/)
    .map((item) => item.split('\n').filter((l) => l.trim()))
    .filter((lines) => lines.length)
    .map(([head, ...rest]) => `<div style="margin:0 0 12px;padding:12px 16px;border:1px solid #EDEDED;border-radius:8px;font-size:15px;line-height:1.6;color:#4F547B;"><strong style="color:#140342;">${escape(head)}</strong>${rest.map((l) => `<br>${escape(l)}`).join('')}</div>`)
    .join('')
// The words an admin saves for one template: the lengths, and only that template's placeholders (the required ones kept).
export function wordsSchema(key: string) {
  const t = editableTemplate(key)!
  const known = (v: string) => [...v.matchAll(PLACEHOLDER)].every((m) => t.placeholders.includes(m[1]))
  const unknownMessage = `Use only these placeholders: ${t.placeholders.map((p) => `{${p}}`).join(', ')}.`
  const line = (min: number, max: number, what: string) =>
    z.string().trim().min(min, `Enter the ${what}.`).max(max, `Keep the ${what} to ${max} characters or fewer.`).refine(known, unknownMessage)
  return z
    .object({
      subject: line(3, 150, 'subject'),
      heading: line(3, 120, 'heading'),
      body: line(10, 4000, 'message'),
      button: t.link ? line(2, 40, 'button text') : z.literal(''),
    })
    .superRefine((w, ctx) => {
      for (const p of t.required ?? []) {
        if (!w.body.includes(`{${p}}`)) ctx.addIssue({ code: 'custom', path: ['body'], message: p in BLOCKS ? `Keep {${p}} in the message: it is where the booking’s details go.` : p === 'message' ? `Keep {${p}} in the message: it is where the team’s note goes.` : `Keep {${p}} in the message: the email needs it.` })
      }
    })
}

// The saved words for a template, or its built-in ones.
export async function wordsFor(db: typeof Db, key: string): Promise<Words> {
  const [row] = await db.execute<{ value: Words }>(sql`select value from ${siteContent} where key = ${`email:${key}`}`)
  return row?.value ?? TEMPLATES[key].words
}

// The finished email: placeholders filled in (a greeting with no first name becomes "Hello,"), paragraphs, bullets and the
// team's quoted note, in the shared frame, with a plain-text copy.
export function renderEmail(key: string, words: Words, vars: Record<string, string>, siteUrl: string, to: string): Email {
  const t = TEMPLATES[key]
  const fill = (s: string) => s.replace(PLACEHOLDER, (_, name: string) => vars[name] ?? '')
  const body = vars.firstName?.trim() ? words.body : words.body.replace(/^(Hi|Hello|Dear) \{firstName\},/m, 'Hello,')
  const blocks = body.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean)
  const href = t.link?.(siteUrl, vars)
  const html = blocks
    .map((b) => {
      if (b === '{message}') return vars.message ? quote(vars.message) : ''
      // a list handed in as lines (the changes our team made, staff-changes)
      if (b === '{changes}') return vars.changes ? `<ul style="margin:0 0 16px;padding-left:20px;font-size:15px;line-height:1.6;color:#4F547B;">${vars.changes.split('\n').filter(Boolean).map((l) => `<li>${escape(l)}</li>`).join('')}</ul>` : ''
      const block = blockOf(b)
      if (block) {
        const value = (vars[b.slice(1, -1)] ?? '').trim()
        return !value ? '' : block === 'boxes' ? boxes(value) : `<p style="margin:0 0 12px;font-size:16px;line-height:1.5;">${escape(value)}</p>`
      }
      const lines = b.split('\n')
      if (lines.every((l) => l.trim().startsWith('- '))) {
        return `<ul style="margin:0 0 16px;padding-left:20px;font-size:15px;line-height:1.6;color:#4F547B;">${lines.map((l) => `<li>${escape(fill(l.trim().slice(2)))}</li>`).join('')}</ul>`
      }
      return `<p style="margin:0 0 12px;font-size:16px;line-height:1.5;">${lines.map((l) => escape(fill(l))).join('<br>')}</p>`
    })
    .join('\n')
  const help = `${siteUrl}/contact-us`
  const footer = `${escape(fill(t.footer))}<br>Questions? Reply to this email or <a href="${help}" style="color:#6440FB;">contact us</a>.`
  const text = [
    ...blocks.map((b) => (b === '{message}' ? vars.message ?? '' : b === '{changes}' ? (vars.changes ?? '').split('\n').filter(Boolean).map((l) => `- ${l}`).join('\n') : fill(b))),
    ...(href && words.button ? [`${fill(words.button)}: ${href}`] : []),
    `Questions? Reply to this email or contact us: ${help}`,
    'The ReadTraining team',
  ]
    .filter(Boolean)
    .join('\n\n')
  return {
    to,
    subject: fill(words.subject),
    text,
    html: page({ title: fill(words.heading), body: html + (href && words.button ? `\n${button(href, fill(words.button))}` : ''), footer }),
  }
}
