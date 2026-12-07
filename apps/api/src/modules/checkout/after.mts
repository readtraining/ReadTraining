import { sql } from '@readtraining/db'

import type { db as Db } from '../../lib/db.mjs'
import { accountForBookingSoon } from './account.mjs'
import { sendBookingEmails, sendPaymentFailedEmail, type FailedWhy } from './emails.mjs'

// What follows a change to a booking's payment, after the commit that made it (CLAUDE.md: emails go after the commit, and a failed
// one never undoes a booking). Called by Stripe's webhook (paid, refunded, a card refused, a payment cancelled), a £0 booking at
// Pay, and the daily tidy-up (settled, or ended). It looks at the booking as it is now, so each caller needs no rules of its own:
//   - paid: a booking made without signing in goes into its email's account (M4-55, account.mts), then the booking emails: the
//     buyer's confirmation and receipt, each learner's joining instructions, each provider's notice (M4-37 to M4-39);
//   - refunded in full because it could no longer be made (paid after its places went, a replaced attempt, its wallet credit given
//     back, the wrong amount): "we've refunded your payment" (M4-40);
//   - ended unpaid after a card was refused (cancelled after too many, or its hold ran out after one): "your booking wasn't
//     completed", with a link back to the basket (M4-40). Never on a first refused card while the learner may still try another,
//     and never for a checkout simply left (no card refused): nothing failed there.
// Each email goes once whatever calls this, and how often (emails.mts). Never throws.

const REFUND_WHY: FailedWhy[] = ['places_gone', 'cancelled', 'wallet_returned', 'wrong_amount']

/** What the booking's state now calls for (pure: after.test.mts). */
export function nextStep(b: { status: string; declines: number; cancelledAfterDeclines: boolean; refundWhy: string | null }):
  | { do: 'booked' }
  | { do: 'failed'; why: FailedWhy }
  | { do: 'nothing' } {
  if (b.status === 'paid') return { do: 'booked' }
  if (b.status === 'refunded') return { do: 'failed', why: (REFUND_WHY as string[]).includes(b.refundWhy ?? '') ? (b.refundWhy as FailedWhy) : 'cancelled' }
  if (b.status === 'cancelled' && b.cancelledAfterDeclines) return { do: 'failed', why: 'too_many_declines' }
  if (b.status === 'failed' && b.declines > 0) return { do: 'failed', why: 'declined' }
  return { do: 'nothing' }
}

export async function afterPayment(db: typeof Db, paymentId: string): Promise<void> {
  try {
    await accountForBookingSoon(db, paymentId)
    const [b] = await db.execute<{ status: string; declines: number; after_declines: boolean; refund_why: string | null }>(sql`
      select p.status::text status,
             (select count(*)::int from public.activity_log a where a.target_type = 'payment' and a.target_id = p.ref and a.action = 'checkout.payment_failed') declines,
             exists (select 1 from public.activity_log a where a.target_type = 'payment' and a.target_id = p.ref and a.action = 'checkout.cancelled_after_declines') after_declines,
             (select a.metadata->>'why' from public.activity_log a where a.target_type = 'payment' and a.target_id = p.ref
                and a.action in ('checkout.late_refunded', 'checkout.payment_mismatch') and coalesce(a.metadata->>'why', '') <> 'other_payment'
                order by a.id desc limit 1) refund_why
      from public.payments p where p.id = ${paymentId}::uuid`)
    if (!b) return
    const step = nextStep({ status: b.status, declines: b.declines, cancelledAfterDeclines: b.after_declines, refundWhy: b.refund_why })
    if (step.do === 'booked') await sendBookingEmails(db, paymentId)
    if (step.do === 'failed') await sendPaymentFailedEmail(db, paymentId, step.why)
  } catch (e) {
    console.error(`after payment ${paymentId}: ${(e as Error)?.message ?? 'error'}`)
  }
}
