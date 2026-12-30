import { sql } from '@readtraining/db'

import type { db as Db } from '../../lib/db.mjs'
import { DONE_WORDS, doneKeyOf } from '../../lib/refundDone.mjs'
import { beforeClosure } from '../me/bookings.mjs'

// Everything ReadTraining holds about one person, for a subject access request (UK GDPR Article 15; Admin › Learners › a learner ›
// Export data, decided 15 Dec 2026, docs/architecture-review-m4.md Task 3). The same data makes the readable report (the admin's
// print page) and the machine-readable copy (Article 20), so both always match:
//   - plain words, no database ids or internal codes: amounts in pounds, dates as ISO strings the page writes the UK way, the
//     customer's own booking references (BK-…, RT-…) as they see them on their receipts;
//   - only data about this person. Their activity is the lines about them: what they did on their own account and bookings, what
//     was done to their account, and what happened to their own bookings and payments. What they did as a provider's team member
//     or on our admin team is about other people and other things, so it is left out; so are emails sent to anyone else;
//   - an IP address only on a line they did themselves (one where our team acted carries our staff's address: never theirs to see).
// Each activity line is worded here (`activityLine`, pure: subjectData.test.mts), so the two files say the same thing.

type Writer = typeof Db

const money = (pence: number) => `£${(pence / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const pounds = (pence: number | null | undefined) => (pence == null ? null : Math.round(pence) / 100)
const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString())
const day = (v: unknown) => (v == null ? null : String(v).slice(0, 10))
// a day in words as the report writes it ("7 April 2027"), for the activity lines
const ukDay = (isoDay: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${isoDay.slice(0, 10)}T00:00:00Z`))

const SIGN_IN: Record<string, string> = { email: 'Email and password', google: 'Google', facebook: 'Facebook' }
const ORG_KIND: Record<string, string> = { provider: 'Training provider', business: 'Business account' }
const ROLE: Record<string, string> = {
  owner: 'Owner', admin: 'Admin', member: 'Member', tutor: 'Tutor', course_editor: 'Course editor', support: 'Support', sales: 'Sales',
  accounts: 'Accounts', marketing: 'Marketing', assistant: 'Assistant',
}
const ORDER_STATUS: Record<string, string> = {
  paid: 'Paid', part_refunded: 'Part refunded', refunded: 'Refunded', cancelled: 'Cancelled', pending: 'Not paid yet', failed: 'Not completed',
}
const PAID_BY: Record<string, string> = {
  card: 'Card', bnpl: 'Klarna', wallet: 'Wallet credit', free: 'No charge', invoice: 'Invoice', payment_link: 'Payment link',
}
const PAYMENT_STATUS: Record<string, string> = { pending: 'Being paid', paid: 'Paid', failed: 'Not completed', refunded: 'Refunded', cancelled: 'Replaced or expired' }
// a refund's state in the customer's words (the same as their booking's page, apps/web data/account.js refund.states); a failure is our
// team's to sort out, and its Stripe reason is never shown
const REFUND_STATUS: Record<string, string> = {
  accepted: 'Accepted by the training provider, being processed by ReadTraining', approved: 'Approved, being refunded', refunded: 'Refunded',
  rejected: 'Not accepted by the training provider', declined: 'Not accepted by ReadTraining', failed: 'Being sorted out by our team', withdrawn: 'Withdrawn by you',
  replaced: 'Replaced by the offer of a full refund or another date, as the date was cancelled',
}
const ENQUIRY_KIND: Record<string, string> = { group: 'A group on a course’s dates', onsite: 'Training at your workplace' }
const ENQUIRY_STATUS: Record<string, string> = { new: 'Received', contacted: 'Contacted', won: 'Went ahead', lost: 'Didn’t go ahead' }

/** What kind of refund a row is, in the customer's words: their own request (also one our team made for them, asked_by learner), our
 *  own refund, or our cancellation of the booking. */
export function refundKind(kind: string, askedBy: string): string {
  if (kind === 'cancel') return 'Booking cancelled by ReadTraining'
  return askedBy === 'learner' ? 'Refund you asked for' : 'Refund by ReadTraining'
}
/** A refund's state in words. An approved refund with no way back saved was settled by hand before refunds were automatic: refunded. */
export function refundStatus(status: string, askedBy: string, backVia: string | null, replaced = false): string {
  if (status === 'withdrawn' && replaced) return REFUND_STATUS.replaced
  if (status === 'requested') return askedBy === 'learner' ? 'Waiting for the training provider' : 'Waiting for a decision'
  if (status === 'approved' && !backVia) return 'Refunded'
  return REFUND_STATUS[status] ?? 'Other'
}

// ---- the activity lines -------------------------------------------------------------------------------------------------------
// What they did themselves, on their own account and bookings
const OWN = [
  'auth.signup', 'auth.email_confirmed', 'auth.login', 'auth.logout', 'auth.password_changed', 'auth.password_check_failed',
  'auth.password_reset_requested', 'auth.two_step_verified', 'account.card_added', 'account.card_default', 'account.card_removed',
  'account.closure_requested', 'account.closure_withdrawn', 'account.password_set', 'profile.address_updated', 'profile.basic_updated',
  'profile.photo_removed', 'profile.photo_updated', 'consent.marketing_given', 'consent.marketing_withdrawn', 'identity.switched',
  'skill_saver.level_reached', 'checkout.started', 'checkout.replaced', 'admin.login', 'admin.invite_accepted', 'provider.member_joined',
  'provider.created', 'provider.reapplied', 'business.created', 'business.deleted', 'refund.requested', 'refund.withdrawn',
]
// Done to their account (by our team, a provider, or the platform)
const ABOUT_ACCOUNT = [
  'admin.account_blocked', 'admin.account_unblocked', 'admin.account_closed', 'admin.wallet_credited', 'admin.data_exported',
  'admin.invited', 'admin.invite_resent', 'admin.invite_cancelled', 'admin.granted', 'admin.updated',
  'provider.member_invited', 'provider.member_invite_resent', 'provider.member_invite_cancelled', 'provider.member_role_changed',
  'provider.member_removed', 'email.welcome_sent', 'email.closure_received_sent', 'email.closure_done_sent', 'email.password_added_sent',
  'email.admin_access_sent',
]
// What happened to their own bookings and payments (only the emails that went to them as the buyer)
const ABOUT_BOOKING = [
  'checkout.paid', 'checkout.payment_failed', 'checkout.hold_ended', 'checkout.paid_late', 'checkout.late_refunded',
  'checkout.cancelled_after_declines', 'checkout.payment_mismatch', 'checkout.replaced',
  'admin.order_booked', 'admin.order_cancelled', 'admin.order_date_set', 'admin.refund_requested', 'admin.refund_approved',
  'admin.refund_declined', 'admin.dispute_opened', 'admin.dispute_won', 'admin.dispute_lost', 'stripe.dispute_opened',
  'stripe.dispute_won', 'stripe.dispute_lost', 'email.booking_confirmation_sent', 'email.payment_failed_sent',
  'email.payment_refunded_sent', 'email.booking_set_password_sent', 'checkout.stripe_cancelled', 'checkout.booking_linked',
  // Milestone 5: refunds and cancellations (J2). The refund emails are logged against the refund (target_type 'refund'), the rest
  // against the order or payment; never our internal note, a Stripe reason or who on our team did it (H1)
  'provider.refund_accepted', 'provider.refund_rejected', 'admin.refund_asked_for_customer', 'admin.refund_paid_by_transfer',
  'admin.refund_paid_another_way', 'admin.refund_recorded', 'admin.refund_matched', 'admin.refund_settled_by_stripe', 'admin.refund_retried', 'refund.sent', 'refund.failed', 'refund.settled_by_dispute',
  'refund.wallet_lost', 'checkout.late_refund_failed', 'admin.late_refund_paid_another_way', 'email.refund_request_received_sent',
  'email.refund_decision_sent', 'email.refund_done_sent', 'email.booking_cancelled_sent', 'email.booking_place_cancelled_sent',
  // an order taken by phone with a payment link (M5-37, M5-38): made, resent, cancelled, the learners filled in, cards refused, and
  // the link emails that went to them
  'provider.order_created', 'admin.order_link_sent', 'checkout.link_resent', 'checkout.link_learners', 'checkout.link_declined', 'checkout.link_stopped',
  'provider.order_cancelled', 'admin.order_link_cancelled', 'email.payment_link_sent', 'email.payment_link_reminder_sent', 'email.payment_link_ended_sent', 'email.payment_link_cancelled_sent',
  // a date the provider cancelled (M5-41): the refund the rule made, a request it replaced, a waiting link it ended, a £0 booking it closed
  'refund.date_cancelled', 'refund.replaced_by_date_cancel', 'checkout.link_ended_by_date', 'order.cancelled_date_closed', 'order.moved',
  // the emails about it to the person who booked (M5-43)
  'email.date_cancelled_sent', 'email.payment_link_ended_date_sent', 'email.booking_moved_sent', 'email.booking_closed_date_sent', 'email.refund_started_sent',
]
// Their team training enquiries (M5-28 to M5-32; stream 2 review #2): sent, the emails that went to them, and passed to a provider.
// Logged against the enquiry (target_type 'enquiry', its reference); never our team's or the provider's private follow-up
const ABOUT_ENQUIRY = ['enquiry.sent', 'admin.enquiry_passed', 'email.enquiry_received_sent', 'email.enquiry_passed_sent']
// Logged about a booking or a refund but not about the person: our team's alerts and working steps, money between us, Stripe and the
// provider, and emails to other people. subjectData.test.mts fails on any booking or refund action that is in none of the lists, so a
// new one is decided here, never missed.
export const NOT_ABOUT_PERSON: Record<string, string> = {
  'refund.not_sent': 'our own working step: a card refund held back (an open dispute, a Stripe dashboard refund not recorded yet) or not reached (a server error); its outcome lines are listed',
  'admin.refund_unrecorded_closed': 'our team closing a Stripe dashboard refund no booking could take (Read Training bears it); the booking’s own refund lines are listed',
  'refund.choice_blocked': 'an alert for our team: the customer’s refund choice waited for a Stripe refund to be recorded; the refund’s own lines are listed',
  'refund.paid_twice': 'an alert for our team that Stripe holds a second refund for one of ours, to sort out with Stripe',
  'refund.wallet_share_clamped': 'an alert for our team: a booking whose money figures disagree, its wallet share capped; the refund’s own lines are listed',
  'refund.event_ignored': 'a message from Stripe we did not act on',
  'refund.overdue_skipped': 'the daily job noting it could not run (no bank holiday list); about no one',
  'refund.overdue_skipped_again': 'the same note on a second night in a row; about no one',
  'checkout.link_intent': 'our own working step: Stripe’s payment made when Pay is pressed on a payment link; the card’s outcome (paid or declined) is listed',
  'checkout.coupon_over_limit': 'a discount code going over its use limit, for our team; about the code',
  'stripe.dispute_amount_differs': 'a bookkeeping alert for our team: Stripe’s figure differs from ours',
  'stripe.dispute_fee': 'the dispute fee between Stripe, ReadTraining and the provider; not the customer’s money',
  'stripe.dispute_fee_charged': 'the dispute fee charged to the provider; not the customer’s money',
  'stripe.dispute_matched': 'links a dispute our team recorded by hand to Stripe’s; the dispute’s own lines are listed',
  'stripe.dispute_refund_open': 'a note telling our team to decline an open refund; the refund’s own lines are listed',
  'stripe.dispute_unmatched': 'a dispute from Stripe that matches no booking of ours',
  'stripe.dispute_unrecorded': 'an alert for our team: a dispute with no booking to record it on',
  'stripe.refund_unrecorded': 'an alert for our team: a refund made in Stripe’s dashboard and not recorded with us',
  'stripe.refund_unrecorded_cleared': 'the same alert closed (that Stripe refund failed or was cancelled)',
  'stripe.refund_unknown': 'a Stripe refund naming a refund of ours we can’t find; an alert for our team',
  'email.refund_requested_sent': 'emailed to the training provider',
  'email.refund_update_sent': 'emailed to the training provider',
  'email.refund_due_soon_sent': 'emailed to the training provider',
  'email.refund_overdue_sent': 'emailed to the training provider',
  'email.provider_booking_sent': 'emailed to the training provider',
  'email.admin_refund_accepted_sent': 'emailed to our team',
  'email.admin_refund_failed_sent': 'emailed to our team',
  'email.admin_refund_check_sent': 'emailed to our team',
  'email.admin_payout_run_ready_sent': 'emailed to our team',
  'email.admin_dispute_opened_sent': 'emailed to our team',
  'email.new_enquiry_sent': 'emailed to the training provider',
  'email.admin_new_enquiry_sent': 'emailed to our team',
  'admin.enquiry_updated': 'our team’s private follow-up on an enquiry (its status and note); not shared',
  'provider.enquiry_updated': 'the training provider’s private follow-up on an enquiry (its status and note); not shared',
  'email.payout_sent_sent': 'emailed to the training provider',
  'email.date_cancelled_learner_sent': 'emailed to a learner on the booking, not the person who booked it',
  'email.admin_dispute_already_lost_sent': 'emailed to our team',
  'email.course_reminder_sent': 'emailed to a learner on the booking (the course reminder), not the person who booked it',
  'enquiry.details_wiped': 'a count of old enquiries whose details were removed after 24 months; names nobody',
  'email.cohort_changed_sent': 'emailed to a learner on the booking, not the person who booked it',
  'email.admin_dispute_won_after_lost_sent': 'emailed to our team',
  'stripe.dispute_won_after_lost': 'an alert for our team: Stripe ruled differently from what we recorded',
  'stripe.dispute_already_lost': 'an alert for our team: Stripe reported a dispute we had already marked lost',
  'email.dispute_opened_sent': 'emailed to the training provider',
  'email.dispute_closed_sent': 'emailed to the training provider',
  'email.admin_refunds_overdue_sent': 'emailed to our team',
  'email.admin_refund_paid_twice_sent': 'emailed to our team',
  'email.admin_late_refund_failed_sent': 'emailed to our team',
  'email.joining_instructions_sent': 'emailed to each learner named on the booking, often other people (the person’s own places are under Courses you were booked on)',
}
export const ACTIVITY_ACTIONS = { own: OWN, aboutAccount: ABOUT_ACCOUNT, aboutBooking: ABOUT_BOOKING, aboutEnquiry: ABOUT_ENQUIRY }

type Meta = Record<string, unknown>
const str = (m: Meta, k: string) => (typeof m[k] === 'string' && (m[k] as string).trim() ? (m[k] as string).trim() : null)
const amount = (m: Meta, k = 'pounds') => (m[k] != null && !Number.isNaN(Number(m[k])) ? money(Math.round(Number(m[k]) * 100)) : null)
const quoted = (s: string | null) => (s ? `: “${s}”` : '')
const by = (identity: string) => (identity === 'admin' ? 'Our team' : identity === 'provider' ? 'A training provider' : 'We')

/**
 * One activity line in plain words for the person it is about, or null for one that isn't worded (left out of both files).
 * `ref` is the booking reference the line is about (a booking line's target), `identity` who did it.
 */
export function activityLine(action: string, m: Meta, identity: string, ref: string | null): string | null {
  const r = ref ? ` ${ref}` : ''
  switch (action) {
    case 'auth.signup': return `You created your account${str(m, 'provider') && str(m, 'provider') !== 'email' ? ` with ${SIGN_IN[str(m, 'provider')!] ?? 'another sign-in'}` : ''}`
    case 'auth.email_confirmed': return 'You confirmed your email address'
    case 'auth.login': return 'You signed in'
    // a session ending is logged whoever ended it (they signed out, our team blocked or closed the account, it expired), so it is
    // never worded as something they did (QA DSR-1, 15 Dec 2026)
    case 'auth.logout': return 'You were signed out'
    case 'auth.password_changed': return 'You changed your password'
    case 'auth.password_check_failed': return 'A wrong password was entered for your account'
    case 'auth.password_reset_requested': return 'A password reset email was asked for'
    case 'auth.two_step_verified': return 'You confirmed a sign-in with two-step verification'
    case 'account.card_added': return 'You saved a card'
    case 'account.card_default': return 'You chose your default card'
    case 'account.card_removed': return 'You removed a saved card'
    case 'account.closure_requested': return 'You asked us to close your account'
    case 'account.closure_withdrawn': return 'You withdrew your request to close your account'
    case 'account.password_set': return 'You added a password to your account'
    case 'profile.address_updated': return 'You updated your address'
    case 'profile.basic_updated': return 'You updated your personal details'
    case 'profile.photo_removed': return 'You removed your profile photo'
    case 'profile.photo_updated': return 'You changed your profile photo'
    case 'consent.marketing_given': return 'You agreed to receive news and offers'
    case 'consent.marketing_withdrawn': return 'You stopped news and offers'
    case 'identity.switched': return 'You switched between your accounts'
    case 'skill_saver.level_reached': return `You reached Skill Saver level ${m.level ?? ''}`.trim()
    case 'checkout.started': return `You started paying for booking${r}${amount(m) ? ` (${amount(m)})` : ''}`
    case 'checkout.replaced': return `You changed your basket, so the unpaid booking${r} was replaced`
    case 'admin.login': return 'You signed in to the ReadTraining admin panel'
    case 'admin.invite_accepted': return 'You accepted your invitation to the ReadTraining team'
    case 'provider.member_joined': return 'You joined a training provider’s team'
    case 'provider.created': return 'You applied to become a training provider'
    case 'provider.reapplied': return 'You applied again to become a training provider'
    case 'business.created': return 'You set up a business account'
    case 'business.deleted': return 'You deleted your business account'
    // their own reason, so it is quoted
    case 'refund.requested': return `You asked for a refund${amount(m) ? ` of ${amount(m)}` : ''} on booking${r}${quoted(str(m, 'reason'))}`
    case 'refund.withdrawn': return `You withdrew your refund request on booking${r}`
    // done to their account
    case 'admin.account_blocked': return `Our team blocked your account${quoted(str(m, 'reason'))}`
    case 'admin.account_unblocked': return 'Our team unblocked your account'
    case 'admin.account_closed': return 'Our team closed your account, as you asked'
    case 'admin.wallet_credited': return `Our team added ${amount(m) ?? 'wallet credit'} to your wallet${quoted(str(m, 'note'))}`
    case 'admin.data_exported': return 'Our team prepared a copy of your data'
    case 'admin.invited': return 'Our team invited you to join the ReadTraining team'
    case 'admin.invite_resent': return 'Our team sent your invitation again'
    case 'admin.invite_cancelled': return 'Our team cancelled your invitation'
    case 'admin.granted': return 'Our team gave you access to the ReadTraining admin panel'
    case 'admin.updated': return 'Our team changed your access to the ReadTraining admin panel'
    case 'provider.member_invited': return 'A training provider invited you to its team'
    case 'provider.member_invite_resent': return 'A training provider sent your team invitation again'
    case 'provider.member_invite_cancelled': return 'A training provider cancelled your team invitation'
    case 'provider.member_role_changed': return `A training provider changed your role on its team${str(m, 'to') ? ` to ${ROLE[str(m, 'to')!] ?? 'another role'}` : ''}`
    case 'provider.member_removed': return 'A training provider removed you from its team'
    case 'email.welcome_sent': return 'We sent you a welcome email'
    case 'email.closure_received_sent': return 'We emailed you that we received your request to close your account'
    case 'email.closure_done_sent': return 'We emailed you that your account was closed'
    case 'email.password_added_sent': return 'We emailed you that a password was added to your account'
    case 'email.admin_access_sent': return 'We emailed you about your access to the ReadTraining admin panel'
    // their bookings and payments
    case 'checkout.paid': return `Booking${r} was paid${amount(m) ? `: ${amount(m)}` : ''}`
    case 'checkout.payment_failed': return `A card payment for booking${r} was declined`
    case 'checkout.hold_ended': return `Booking${r} ended unpaid and its places were released`
    case 'checkout.paid_late': return `Booking${r} was paid after its hold ended, and was booked`
    case 'checkout.late_refunded': return `Booking${r} was paid after it could no longer be made, and was refunded in full`
    case 'checkout.cancelled_after_declines': return `Booking${r} was cancelled after several declined cards`
    case 'checkout.payment_mismatch': return `A payment for booking${r} didn’t match it and was refunded`
    case 'admin.order_booked': return `Our team booked${r} for you${amount(m) ? ` (${amount(m)}${str(m, 'method') ? `, ${PAID_BY[str(m, 'method')!]?.toLowerCase() ?? ''}` : ''})` : ''}`
    case 'admin.order_cancelled': return `Our team cancelled booking${r}${quoted(str(m, 'reason'))}`
    case 'admin.order_date_set': return `Our team set the date of booking${r}${str(m, 'startsOn') ? `: it starts on ${ukDay(str(m, 'startsOn')!)}` : ''}`
    case 'admin.refund_requested': return `Our team started a refund${amount(m) ? ` of ${amount(m)}` : ''} on booking${r}${quoted(str(m, 'reason'))}`
    case 'admin.refund_approved': return `A refund${amount(m) ? ` of ${amount(m)}` : ''} on booking${r} was approved`
    case 'admin.refund_declined': return `A refund${amount(m) ? ` of ${amount(m)}` : ''} on booking${r} was declined${quoted(str(m, 'reason'))}`
    case 'admin.refund_asked_for_customer': return `Our team asked the training provider for a refund${amount(m) ? ` of ${amount(m)}` : ''} on booking${r} for you${quoted(str(m, 'reason'))}`
    // the provider's reply is sent to the customer, so it is quoted
    case 'provider.refund_accepted': return `The training provider accepted your refund request on booking${r}${amount(m) ? ` (${amount(m)})` : ''}${quoted(str(m, 'reason'))}`
    case 'provider.refund_rejected': return `The training provider didn’t accept your refund request on booking${r}${quoted(str(m, 'reason'))}`
    case 'admin.refund_paid_by_transfer': return `Our team paid your refund${amount(m) ? ` of ${amount(m)}` : ''} on booking${r} by bank transfer`
    // its note is our team's own record, never shown
    case 'admin.refund_paid_another_way': return `Our team paid your refund${amount(m) ? ` of ${amount(m)}` : ''} on booking${r} back to you another way`
    case 'admin.refund_recorded': return `A refund${amount(m) ? ` of ${amount(m)}` : ''} on booking${r} was made to the card or account you paid with`
    // S5: a refund of ours that a refund made in Stripe's dashboard paid: the money reached them that way
    // C7: their open request, paid by a refund made in Stripe's dashboard and settled by our team
    case 'admin.refund_settled_by_stripe': return `Your refund request on booking${r} was refunded${amount(m) ? ` (${amount(m)})` : ''} to the card or account you paid with`
    case 'admin.refund_matched': return `Your refund${amount(m) ? ` of ${amount(m)}` : ''} on booking${r} was made to the card or account you paid with`
    case 'admin.refund_retried': return `Our team tried your card refund${amount(m) ? ` of ${amount(m)}` : ''} on booking${r} again`
    case 'refund.sent': return `Your refund${amount(m) ? ` of ${amount(m)}` : ''} on booking${r} was sent to the card or account you paid with`
    // never Stripe's reason
    case 'refund.failed': return `Your card refund${amount(m) ? ` of ${amount(m)}` : ''} on booking${r} didn’t go through, so our team took it on`
    case 'refund.settled_by_dispute': return `The refund on booking${r} was closed, as your bank had already given the money back in the dispute`
    case 'refund.wallet_lost': return `${amount(m) ? `${amount(m)} of the refund` : 'Part of the refund'} on booking${r} was wallet credit, which closed with your account`
    case 'checkout.late_refund_failed': return `The refund of your payment for booking${r}${amount(m) ? ` (${amount(m)})` : ''} didn’t go through, so our team took it on`
    case 'admin.late_refund_paid_another_way': return `Our team paid back your payment for booking${r} another way`
    case 'checkout.stripe_cancelled': return `Booking${r} ended unpaid, as its payment was cancelled, and its places were released`
    case 'checkout.booking_linked': return `Booking${r}, made with your email address, was added to your account`
    case 'admin.dispute_opened':
    case 'stripe.dispute_opened': return `A payment for booking${r} was disputed with the card issuer`
    case 'admin.dispute_won':
    case 'stripe.dispute_won': return `The dispute on booking${r} was closed in our favour`
    case 'admin.dispute_lost':
    case 'stripe.dispute_lost': return `The dispute on booking${r} was closed in your favour, and the money given back`
    case 'email.booking_confirmation_sent': return `We emailed you the confirmation and receipt for booking${r}`
    // an order taken by phone with a payment link (M5-37, M5-38)
    case 'provider.order_created': return `The training provider took booking${r} for you by phone${amount(m) ? ` (${amount(m)})` : ''}`
    case 'admin.order_link_sent': return `Our team took booking${r} for you and sent a payment link${amount(m) ? ` (${amount(m)})` : ''}`
    case 'checkout.link_resent': return `The payment link for booking${r} was sent again`
    case 'checkout.link_learners': return `The learners for booking${r} were filled in on its payment page`
    case 'checkout.link_declined': return `A card payment for booking${r} was declined`
    case 'checkout.link_stopped': return `The payment link for booking${r} stopped taking cards after several declined cards`
    case 'provider.order_cancelled': return `The training provider cancelled the unpaid booking${r}`
    case 'admin.order_link_cancelled': return `Our team cancelled the unpaid booking${r}`
    case 'email.payment_link_sent': return `We emailed you the payment link for booking${r}`
    case 'email.payment_link_reminder_sent': return `We reminded you to pay for booking${r}`
    case 'email.payment_link_ended_sent': return `We emailed you that the payment link for booking${r} ended`
    case 'email.payment_link_cancelled_sent': return `We emailed you that the payment link for booking${r} was cancelled`
    case 'email.payment_failed_sent': return `We emailed you that booking${r} wasn’t completed`
    case 'email.payment_refunded_sent': return `We emailed you that the payment for booking${r} was refunded`
    case 'email.booking_set_password_sent': return 'We emailed you a link to set your password'
    case 'email.refund_request_received_sent': return `We emailed you that the refund request on booking${r} was passed to the training provider`
    case 'email.refund_decision_sent': return `We emailed you the decision on the refund request for booking${r}`
    case 'email.refund_done_sent': return `We emailed you that the refund on booking${r} was paid back`
    case 'email.booking_cancelled_sent': return `We emailed you that booking${r} was cancelled`
    case 'email.booking_place_cancelled_sent': return `We emailed you that a place on booking${r} was cancelled`
    case 'enquiry.sent': return `You sent team training enquiry${r}`
    case 'refund.date_cancelled': return `Booking${r} was refunded in full because its date was cancelled`
    case 'refund.replaced_by_date_cancel': return `Your refund request on booking${r} was replaced by the offer of a full refund or another date, as the date was cancelled`
    case 'checkout.link_ended_by_date': return `The payment link for booking${r} ended because the date was cancelled`
    case 'order.moved': return `Booking${r} was moved to another date${str(m, 'startsOn') ? ` (${ukDay(str(m, 'startsOn')!)})` : ''} after its date was cancelled`
    case 'email.date_cancelled_sent': return `We emailed you that the date of booking${r} was cancelled, with your choice of a refund or another date`
    case 'email.payment_link_ended_date_sent': return `We emailed you that the payment link for booking${r} ended because the date was cancelled`
    case 'email.refund_started_sent': return `We emailed you that the refund on booking${r} had started`
    case 'email.booking_closed_date_sent': return `We emailed you that booking${r} was closed after its date was cancelled`
    case 'email.booking_moved_sent': return `We emailed you that booking${r} moved to another date`
    case 'order.cancelled_date_closed': return str(m, 'why') === 'dispute_lost' ? `Booking${r} was closed: its date was cancelled, and your bank returned the payment through your dispute` : `Booking${r} was closed because its date was cancelled and no other date was chosen`
    case 'admin.enquiry_passed': return `Our team passed enquiry${r} to ${str(m, 'passedTo') ?? str(m, 'provider') ?? 'a training provider'}, who will reply to you`
    case 'email.enquiry_received_sent': return `We emailed you that we received enquiry${r}`
    case 'email.enquiry_passed_sent': return `We emailed you that enquiry${r} was passed to a training provider`
  }
  return identity ? `${by(identity)} made a change about your account` : null
}

export const BLOCK_SIGN_OUT = 'You were signed out because our team blocked your account'

export type SubjectData = Awaited<ReturnType<typeof subjectData>>

export async function subjectData(db: Writer, userId: string) {
  const [account] = await db.execute<{ email: string; phone: string | null; created_at: string; email_confirmed_at: string | null; last_sign_in_at: string | null; providers: string[] | null }>(sql`
    select u.email, u.phone, u.created_at, u.email_confirmed_at, u.last_sign_in_at, coalesce(array(select jsonb_array_elements_text(u.raw_app_meta_data->'providers')), '{}') providers
    from auth.users u where u.id = ${userId}::uuid`)
  const [profile] = await db.execute<{ first_name: string | null; last_name: string | null; date_of_birth: string | null; phone: string | null; address_line1: string | null; address_line2: string | null; city: string | null; postcode: string | null; marketing_opt_in: boolean | null; marketing_opt_in_at: string | null; has_photo: boolean }>(sql`
    select first_name, last_name, date_of_birth::text, phone, address_line1, address_line2, city, postcode, marketing_opt_in, marketing_opt_in_at, avatar_url is not null has_photo
    from public.profiles where id = ${userId}::uuid`)
  const email = (account?.email ?? '').toLowerCase()
  const [organisations, orders, learner, payments, wallet, basket, notifications, skillSaver, stripe, refunds, enquiries] = await Promise.all([
    db.execute<{ type: string; name: string; role: string; job_title: string | null; joined_at: string }>(sql`
      select o.type, o.name, m.role::text role, m.job_title, m.created_at joined_at
      from public.organisation_members m join public.organisations o on o.id = m.organisation_id where m.user_id = ${userId}::uuid order by m.created_at`),
    db.execute<{ ref: string; created_at: string; course_title: string; package_name: string | null; starts_on: string | null; quantity: number; gross_pence: number; discount_pence: number; method: string; status: string; buyer_name: string; buyer_email: string; buyer_phone: string | null; buyer_company: string | null; billing_line1: string | null; billing_city: string | null; billing_postcode: string | null; coupon_code: string | null }>(sql`
      select ref, created_at, course_title, package_name, starts_on::text, quantity, gross_pence, discount_pence, method::text method, status::text status, buyer_name,
             buyer_email, buyer_phone, buyer_company, billing_line1, billing_city, billing_postcode, coupon_code
      from public.orders where buyer_user_id = ${userId}::uuid and status not in ('pending', 'failed') order by created_at`),
    email
      ? db.execute<{ ref: string; course_title: string; starts_on: string | null; first_name: string; last_name: string; email: string; phone: string | null; first_aid: string | null }>(sql`
          select o.ref, o.course_title, o.starts_on::text, d.first_name, d.last_name, d.email, d.phone, d.first_aid
          from public.order_delegates d join public.orders o on o.id = d.order_id
          -- a place booked for this email before an earlier account with it was closed is that person's, not this one's
          where lower(d.email) = ${email} and o.status not in ('pending', 'failed') and not ${beforeClosure(email, sql`o.created_at`)} order by d.created_at`)
      : Promise.resolve([]),
    db.execute<{ ref: string; amount_pence: number; wallet_pence: number; status: string; created_at: string }>(sql`
      select ref, amount_pence, wallet_pence, status::text status, created_at from public.payments where buyer_user_id = ${userId}::uuid order by created_at`),
    db.execute<{ at: string; amount_pence: number; note: string | null }>(sql`select at, amount_pence, note from public.wallet_entries where user_id = ${userId}::uuid order by at`),
    db.execute<{ items: Record<string, unknown>[] | null; updated_at: string }>(sql`select items, updated_at from public.saved_baskets where user_id = ${userId}::uuid`),
    db.execute<{ title: string; read_at: string | null; created_at: string }>(sql`select title, read_at, created_at from public.notifications where user_id = ${userId}::uuid order by created_at`),
    db.execute<{ level: number; reached_at: string }>(sql`select level, reached_at from public.skill_saver_levels where user_id = ${userId}::uuid`),
    db.execute(sql`select 1 from public.stripe_customers where user_id = ${userId}::uuid`),
    // every refund and cancellation on the bookings they bought (J2): never our internal notes, Stripe's ids or reasons, or who on our
    // team acted; a failure only as a fact, for where the money went
    db.execute<{ ref: string; course_title: string; extra: string | null; kind: string; asked_by: string; asked_pence: number; amount_pence: number; status: string; reason: string; provider_reply: string | null; decision_note: string | null; back_via: string | null; back_outside_pence: number | null; card_failed: boolean; created_at: string; provider_decided_at: string | null; decided_at: string | null; refunded_at: string | null; by_dispute: boolean; wallet_lost: boolean; replaced: boolean }>(sql`
      select o.ref, o.course_title, x.name extra, r.kind, r.asked_by, r.asked_pence, r.amount_pence, r.status::text status, r.reason, r.provider_reply, r.decision_note,
             r.back_via, r.back_outside_pence, r.failure_reason is not null card_failed, r.created_at, r.provider_decided_at, r.decided_at, r.refunded_at,
             exists (select 1 from public.activity_log s where s.action = 'refund.settled_by_dispute' and s.metadata->>'refund' = r.id::text) by_dispute,
             exists (select 1 from public.activity_log s where s.action = 'refund.wallet_lost' and s.metadata->>'refund' = r.id::text) wallet_lost,
             exists (select 1 from public.activity_log s where s.action = 'refund.replaced_by_date_cancel' and s.metadata->>'refund' = r.id::text) replaced
      from public.refunds r join public.orders o on o.id = r.order_id left join public.order_extras x on x.id = r.extra_id
      where o.buyer_user_id = ${userId}::uuid order by r.created_at`),
    // team training enquiries sent from their email (J2; architecture review A8), with the same rule as their places: one sent before an
    // earlier account with this email was closed is that person's. Never the provider's or our team's private note
    email
      ? db.execute<{ ref: string; kind: string; status: string; about: string; name: string; email: string; phone: string | null; company: string | null; people: number | null; location: string | null; preferred_dates: string | null; message: string | null; created_at: string; provider: string | null }>(sql`
          select e.ref, e.kind, e.status, e.about, e.name, e.email, e.phone, e.company, e.people, e.location, e.preferred_dates, e.message, e.created_at, g.name provider
          from public.enquiries e left join public.organisations g on g.id = e.provider_id
          where lower(e.email) = ${email} and not ${beforeClosure(email, sql`e.created_at`)} order by e.created_at`)
      : Promise.resolve([]),
  ])

  // the activity lines about them (see the top of the file), each with its booking reference when it is about a booking; the IP
  // address only where they did it themselves
  // a refund's lines (its emails) are logged against the refund (target_type 'refund', its id), and shown with its booking's reference;
  const lines = await db.execute<{ at: string; action: string; identity: string; self: boolean; target_type: string; target_id: string | null; refund_ref: string | null; metadata: Meta | null; ip: string | null }>(sql`
    select l.at, l.action, l.actor_identity identity, coalesce(l.actor_user_id = ${userId}::uuid, false) self, l.target_type, l.target_id, l.metadata,
           case when l.target_type = 'refund' then (select o.ref from public.refunds r join public.orders o on o.id = r.order_id where r.id::text = l.target_id) end refund_ref,
           case when l.actor_user_id = ${userId}::uuid then l.ip end ip
    from public.activity_log l
    where (l.actor_user_id = ${userId}::uuid and l.action in (${sql.join(OWN.map((a) => sql`${a}`), sql`, `)}))
       or (l.target_id = ${userId}::text and l.action in (${sql.join(ABOUT_ACCOUNT.map((a) => sql`${a}`), sql`, `)}))
       or (l.action in (${sql.join(ABOUT_BOOKING.map((a) => sql`${a}`), sql`, `)}) and (
            (l.target_type = 'order' and l.target_id in (select ref from public.orders where buyer_user_id = ${userId}::uuid))
         or (l.target_type = 'payment' and l.target_id in (select ref from public.payments where buyer_user_id = ${userId}::uuid))
         or (l.target_type = 'refund' and l.target_id in (select r.id::text from public.refunds r join public.orders o on o.id = r.order_id where o.buyer_user_id = ${userId}::uuid))))
       or (${email !== ''} and l.action in (${sql.join(ABOUT_ENQUIRY.map((a) => sql`${a}`), sql`, `)}) and l.target_type = 'enquiry'
           and l.target_id in (select e.ref from public.enquiries e where lower(e.email) = ${email} and not ${beforeClosure(email, sql`e.created_at`)}))
    order by l.id`)
  const blocks = lines.filter((l) => l.action === 'admin.account_blocked').map((l) => Date.parse(l.at))
  // pages and actions their account couldn't open: one summary line, not hundreds
  const [refused] = await db.execute<{ n: number; first: string | null; last: string | null }>(sql`
    select count(*)::int n, min(at) first, max(at) last from public.activity_log where actor_user_id = ${userId}::uuid and action = 'access.denied'`)

  const name = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || null
  return {
    preparedAt: new Date().toISOString(),
    person: {
      name,
      email: account?.email ?? null,
      phone: profile?.phone || account?.phone || null,
      dateOfBirth: profile?.date_of_birth ?? null,
      address: [profile?.address_line1, profile?.address_line2, profile?.city, profile?.postcode].filter(Boolean),
      newsAndOffers: profile?.marketing_opt_in ? { agreed: true, since: iso(profile.marketing_opt_in_at) } : { agreed: false, since: null },
      profilePhoto: Boolean(profile?.has_photo),
    },
    signIn: {
      accountCreated: iso(account?.created_at),
      emailConfirmed: iso(account?.email_confirmed_at),
      lastSignIn: iso(account?.last_sign_in_at),
      methods: (account?.providers ?? []).map((p) => SIGN_IN[p] ?? 'Another sign-in'),
      savedCardsWithStripe: stripe.length > 0,
    },
    accounts: organisations.map((o) => ({ kind: ORG_KIND[o.type] ?? 'Account', name: o.name, role: ROLE[o.role] ?? 'Member', jobTitle: o.job_title || null, since: iso(o.joined_at) })),
    bookings: orders.map((o) => ({
      reference: o.ref,
      booked: iso(o.created_at),
      course: o.course_title,
      package: o.package_name,
      starts: day(o.starts_on),
      places: o.quantity,
      price: pounds(o.gross_pence),
      discount: pounds(o.discount_pence) || null,
      paid: pounds(o.gross_pence - o.discount_pence),
      paidBy: PAID_BY[o.method] ?? 'Other',
      status: ORDER_STATUS[o.status] ?? 'Other',
      discountCode: o.coupon_code,
      billedTo: { name: o.buyer_name, email: o.buyer_email, phone: o.buyer_phone, company: o.buyer_company, address: [o.billing_line1, o.billing_city, o.billing_postcode].filter(Boolean) },
    })),
    coursesAsLearner: learner.map((x) => ({
      reference: x.ref, course: x.course_title, starts: day(x.starts_on), name: `${x.first_name} ${x.last_name}`.trim(), email: x.email, phone: x.phone,
      firstAid: x.first_aid === 'have' ? 'Has a certificate' : x.first_aid === 'need' ? 'Needs first aid' : null,
    })),
    payments: payments.map((p) => ({ reference: p.ref, date: iso(p.created_at), byCard: pounds(p.amount_pence), fromWallet: pounds(p.wallet_pence) || null, status: PAYMENT_STATUS[p.status] ?? 'Other' })),
    refunds: refunds.map((x) => {
      const learnerAsked = x.asked_by === 'learner'
      return {
        reference: x.ref,
        course: x.extra ? `${x.course_title}: ${x.extra}` : x.course_title,
        kind: refundKind(x.kind, x.asked_by),
        asked: pounds(x.asked_pence),
        amount: pounds(x.amount_pence),
        status: refundStatus(x.status, x.asked_by, x.back_via, x.replaced),
        // where the money went once it is back: the refund-done email's words
        paidBack: x.status === 'refunded'
          ? DONE_WORDS[doneKeyOf({ backVia: x.back_via, outsidePence: x.back_outside_pence, amountPence: x.amount_pence, failureReason: x.card_failed ? 'failed' : null, byDispute: x.by_dispute, walletLost: x.wallet_lost })] ?? null
          : null,
        requested: iso(x.created_at),
        providerDecided: iso(x.provider_decided_at),
        decided: iso(x.decided_at),
        refunded: iso(x.refunded_at),
        // their own reason; our team's reasons on every refund (the person's own data: the user 21 Dec; H1 is about providers): our
        // reason for a refund or cancellation of ours, and our decision note
        yourReason: learnerAsked ? x.reason : null,
        providerReply: x.provider_reply,
        ourReason: [learnerAsked ? null : x.reason, x.decision_note].filter(Boolean).join(' ') || null,
      }
    }),
    enquiries: enquiries.map((e) => ({
      reference: e.ref, sent: iso(e.created_at), about: e.about, kind: ENQUIRY_KIND[e.kind] ?? 'Team training', sentTo: e.provider ?? 'ReadTraining',
      status: ENQUIRY_STATUS[e.status] ?? 'Other', name: e.name, email: e.email, phone: e.phone, company: e.company, people: e.people,
      location: e.location, preferredDates: e.preferred_dates, message: e.message,
    })),
    wallet: {
      balance: pounds(wallet.reduce((n, w) => n + w.amount_pence, 0)),
      entries: wallet.map((w) => ({ date: iso(w.at), amount: pounds(w.amount_pence), note: w.note })),
    },
    savedBasket: (basket[0]?.items ?? []).map((i) => ({ course: String(i.title ?? 'A course'), date: i.date ? String(i.date) : null, places: Number(i.places ?? i.quantity ?? 1) || 1 })),
    notifications: notifications.map((n) => ({ date: iso(n.created_at), title: n.title, read: Boolean(n.read_at) })),
    skillSaver: skillSaver[0] ? { level: skillSaver[0].level, reached: iso(skillSaver[0].reached_at) } : null,
    activity: [
      ...lines.flatMap((l) => {
        const ref = l.target_type === 'order' || l.target_type === 'payment' || l.target_type === 'enquiry' ? l.target_id : l.target_type === 'refund' ? l.refund_ref : null
        // a sign-out within a minute of our team blocking the account is the block ending their sessions (it is logged a moment
        // before the block's own line)
        const byBlock = l.action === 'auth.logout' && blocks.some((at) => Math.abs(at - Date.parse(l.at)) <= 60_000)
        const what = byBlock ? BLOCK_SIGN_OUT : activityLine(l.action, l.metadata ?? {}, l.self ? '' : l.identity, ref)
        return what ? [{ date: iso(l.at), what, ...(l.ip ? { ipAddress: l.ip } : {}) }] : []
      }),
      ...(refused.n ? [{ date: iso(refused.last), what: `${refused.n} ${refused.n === 1 ? 'time' : 'times'} a page or action wasn’t open to your account (between ${ukDay(iso(refused.first)!)} and ${ukDay(iso(refused.last)!)})` }] : []),
    ],
  }
}
