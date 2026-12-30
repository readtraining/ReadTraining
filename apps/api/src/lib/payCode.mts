import { createHash } from 'node:crypto'

// The pay link's code: the payment's key and the buyer's email (lower case). A Resend to a corrected email changes it, so the link
// the mistyped address received stops working ("This payment link isn't valid…"): only the person it now belongs to can open the
// booking, and see its learners once paid (outside review #1, 22 Dec; the payment-links plan's "a new secret"). ONE helper for every
// reader: the pay page's check, the sender's Copy link and the link emails. Its own file, so the emails can read it without loading
// handOrder.mts (and the quote it reads at load time): a load-order loop otherwise.
export const payCode = (idempotencyKey: string, email: string | null) => createHash('sha256').update(`pay:${idempotencyKey}:${(email ?? '').toLowerCase()}`, 'utf8').digest('hex')
