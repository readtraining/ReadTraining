// Bookings whose 15-minute hold ran out over an hour ago, as the daily job handles them (modules/checkout/tidy.mts, M4-31): ended
// (their Stripe payment cancelled first, the booking failed, any wallet credit given back), or, paid at Stripe though we never heard,
// settled by the late-payment rule (booked, or refunded if their places had gone). Vercel runs the job on Production only, so on
// development and Preview it is run by hand. The shared dev database holds the tester's bookings too: ask first.
//
//   pnpm --filter @readtraining/api tidy:holds              list them (no change)
//   pnpm --filter @readtraining/api tidy:holds --confirm    act on them (as many runs as it takes, TIDY_LIMIT at a time)
import { db } from '../lib/db.mjs'
import { GRACE_MINUTES } from '../modules/checkout/holds.mjs'
import { lapsedBookings, tidyHolds } from '../modules/checkout/tidy.mjs'

const lapsed = await lapsedBookings(db, 10_000)
console.log(`${lapsed.length} pending booking${lapsed.length === 1 ? '' : 's'} whose hold ended over ${GRACE_MINUTES} minutes ago.`)
for (const p of lapsed) console.log(`  ${p.ref}${p.intent ? `  (${p.intent})` : '  (no Stripe payment)'}`)
if (!lapsed.length) process.exit(0)
if (!process.argv.includes('--confirm')) {
  console.log('\nNothing changed. Run again with --confirm to act on them.')
  process.exit(0)
}
const total = { ended: 0, settled: 0, left: 0, skipped: 0 }
for (;;) {
  const r = await tidyHolds(db)
  total.ended += r.ended
  total.settled += r.settled
  total.left += r.left
  total.skipped += r.skipped
  if (!r.more || r.ended + r.settled === 0) break
}
console.log(`\n${total.ended} ended; ${total.settled} paid at Stripe but never recorded, settled (booked, or refunded if their places had gone); ${total.left} still being paid; ${total.skipped} skipped (Stripe couldn't be asked: run again).`)
process.exit(0)
