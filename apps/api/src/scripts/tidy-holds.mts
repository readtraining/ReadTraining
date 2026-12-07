// Bookings whose 15-minute hold ran out unpaid over an hour ago, ended as the daily job ends them (modules/checkout/holds.mts, M4-31):
// their Stripe payment cancelled first, then the booking failed and any wallet credit given back. Vercel runs the job on Production
// only, so on development and Preview it is run by hand. The shared dev database holds the tester's bookings too: ask first.
//
//   pnpm --filter @readtraining/api tidy:holds              list them (no change)
//   pnpm --filter @readtraining/api tidy:holds --confirm    end them (as many runs as it takes, TIDY_LIMIT at a time)
import { db } from '../lib/db.mjs'
import { GRACE_MINUTES, lapsedBookings, tidyHolds } from '../modules/checkout/holds.mjs'

const lapsed = await lapsedBookings(db, 10_000)
console.log(`${lapsed.length} pending booking${lapsed.length === 1 ? '' : 's'} whose hold ended over ${GRACE_MINUTES} minutes ago.`)
for (const p of lapsed) console.log(`  ${p.ref}${p.intent ? `  (${p.intent})` : '  (no Stripe payment)'}`)
if (!lapsed.length) process.exit(0)
if (!process.argv.includes('--confirm')) {
  console.log('\nNothing changed. Run again with --confirm to end them.')
  process.exit(0)
}
const total = { ended: 0, left: 0, skipped: 0 }
for (;;) {
  const r = await tidyHolds(db)
  total.ended += r.ended
  total.left += r.left
  total.skipped += r.skipped
  if (!r.more || r.ended === 0) break
}
console.log(`\n${total.ended} ended; ${total.left} left for Stripe's webhook (paid or being paid); ${total.skipped} skipped (Stripe couldn't be asked: run again).`)
process.exit(0)
