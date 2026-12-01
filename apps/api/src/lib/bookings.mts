import { sql } from '@readtraining/db'
import type { SQL } from '@readtraining/db'

import type { db as Db } from './db.mjs'

type Writer = typeof Db | Parameters<Parameters<typeof Db.transaction>[0]>[0]

// A date's bookings, in one place. An order belongs to one date (orders.cohort_id, migration 0055), so every count of a date's
// places, and whether it can be deleted, moved or retimed, reads that link: never the course and start day, which two dates of a
// course can share (two venues on one day) and which an edit can change.

/** The order statuses that hold places: paid and part refunded (a refunded or cancelled order has given its places back). */
const HOLDING = sql`('paid', 'part_refunded')`

/** Places booked on a date, as SQL: `cohortId` is a column (cohorts.id in a list) or a value. */
export const placesBookedSql = (cohortId: SQL | string) =>
  sql<number>`(select coalesce(sum(o.quantity), 0)::int from public.orders o where o.cohort_id = ${cohortId} and o.status in ${HOLDING})`

/** Places booked on a date: what its places can't go below, and what makes its days, times and venue fixed. */
export async function placesBooked(db: Writer, cohortId: string): Promise<number> {
  const [r] = await db.execute<{ n: number }>(sql`select ${placesBookedSql(cohortId)} n`)
  return r?.n ?? 0
}

/** An order that never went through (`o` is the orders alias): its payment failed, or its checkout was left pending until the
 *  payment's place hold ran out. It books nothing, so it never keeps a date from being deleted or moved. */
const deadOrder = sql`(o.status = 'failed' or (o.status = 'pending' and coalesce((select p.hold_expires_at from public.payments p where p.id = o.payment_id), '-infinity') <= now()))`

/** Whether any order was made on a date, refunded or not (an abandoned or failed checkout doesn't count): such a date is the
 *  record of what was bought, so it is never deleted (the database refuses it too: orders.cohort_id restricts) or moved to
 *  another course. */
export async function hasOrders(db: Writer, cohortId: string): Promise<boolean> {
  const [r] = await db.execute<{ any: boolean }>(sql`select exists (select 1 from public.orders o where o.cohort_id = ${cohortId}::uuid and not ${deadOrder}) "any"`)
  return Boolean(r?.any)
}

/** Before a date is deleted: its dead orders let go of it (kept, with no date), so orders.cohort_id's restrict doesn't refuse
 *  the delete. They stay on record with their payment, and a payment that succeeds after its hold ran out still finds its
 *  order to refund. Call it under the date's lock, after hasOrders. */
export async function unlinkDeadOrders(db: Writer, cohortId: string): Promise<void> {
  await db.execute(sql`update public.orders o set cohort_id = null, updated_at = now() where o.cohort_id = ${cohortId}::uuid and ${deadOrder}`)
}
