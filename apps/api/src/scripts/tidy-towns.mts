// Venue towns saved before towns were tidied on save: one typed all in capitals ("GLASGOW") or all in small letters shows that way
// in the header's Location menu, the town pages and the course page. A venue saved now gets the usual capitals (townName in
// lib/postcode.mts, provider.venues.save); this gives the venues saved before it the same, so every town reads one way. It lists
// what it would change and, with --confirm, changes it. A town typed with its own mix of capitals is left alone.
//
//   pnpm --filter @readtraining/api tidy:towns              list the towns it would tidy (no change)
//   pnpm --filter @readtraining/api tidy:towns --confirm    tidy them
//   pnpm live --filter @readtraining/api tidy:towns ...     the same on the live project (look at the list first)
import { eq, venues } from '@readtraining/db'

import { db } from '../lib/db.mjs'
import { townName } from '../lib/postcode.mjs'

const confirm = process.argv.includes('--confirm')

const rows = await db.select({ id: venues.id, name: venues.name, city: venues.city }).from(venues)
const changes = rows.map((v) => ({ ...v, to: townName(v.city) })).filter((v) => v.to !== v.city)

if (!changes.length) {
  console.log('Every venue town already reads as it should.')
  process.exit(0)
}
for (const v of changes) console.log(`${v.name}: "${v.city}" → "${v.to}"`)
if (!confirm) {
  console.log(`\n${changes.length} ${changes.length === 1 ? 'town' : 'towns'} to tidy. Run again with --confirm to change them.`)
  process.exit(0)
}
// only the town's spelling changes: the same town, so its map point, town page and anything checked against it stay as they are
for (const v of changes) await db.update(venues).set({ city: v.to }).where(eq(venues.id, v.id))
console.log(`\n${changes.length} ${changes.length === 1 ? 'town' : 'towns'} tidied.`)
process.exit(0)
