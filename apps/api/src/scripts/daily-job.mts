// The daily job by hand (modules/jobs/daily.mts, M5-48). Vercel's cron runs it on the live site only; on development and Preview it
// is run here. The shared dev database holds the Tester's bookings too, and a step may call Stripe: ask first before --confirm.
//
//   pnpm --filter @readtraining/api daily:job                        list the steps and what each would look at (no change)
//   pnpm --filter @readtraining/api daily:job --confirm              run every step except the live-only ones (they send real emails)
//   pnpm --filter @readtraining/api daily:job --only holds [--confirm]   one step (a live-only one only when named here)
import { db } from '../lib/db.mjs'
import { DAILY_STEPS, runDaily } from '../modules/jobs/daily.mjs'

const at = process.argv.indexOf('--only')
const only = at >= 0 ? process.argv[at + 1] : null
if (only && !DAILY_STEPS.some((s) => s.name === only)) {
  console.log(`No step called "${only}". Steps: ${DAILY_STEPS.map((s) => s.name).join(', ')}.`)
  process.exit(1)
}
const steps = DAILY_STEPS.filter((s) => (only ? s.name === only : !s.liveOnly))
for (const s of DAILY_STEPS) {
  if (!steps.includes(s)) {
    console.log(`- ${s.name}: ${s.label} (left out${s.liveOnly ? ': live only, name it with --only to run it' : ''})`)
    continue
  }
  const would = s.preview ? await s.preview(db) : null
  console.log(`- ${s.name}: ${s.label}${would ? `: ${would.length} to look at` : ''}`)
  for (const line of (would ?? []).slice(0, 50)) console.log(`    ${line}`)
}
if (!process.argv.includes('--confirm')) {
  console.log('\nNothing changed. Run again with --confirm to run these steps.')
  process.exit(0)
}
const run = await runDaily(steps, { conn: db })
if (run.busy) {
  console.log('Another run of the daily job is going: nothing done. Try again in a few minutes.')
  process.exit(1)
}
for (const o of run.steps) console.log(`${o.name}: ${o.status}${o.result ? ` ${JSON.stringify(o.result)}` : ''}${o.error ? ` (${o.error})` : ''} in ${o.ms} ms`)
process.exit(run.steps.some((o) => o.status === 'failed') ? 1 : 0)
