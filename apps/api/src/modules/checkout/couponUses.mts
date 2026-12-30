import { sql, type SQL } from '@readtraining/db'

import type { db as Db } from '../../lib/db.mjs'
import { GRACE_MINUTES } from './holds.mjs'

// A coupon's uses: the one rule the basket, Pay, the Coupons page and coupon delete all read (F1, 16 Dec 2026). A use is counted once
// paid (coupons.used, markPaid). Until then a booking with the coupon on it reserves a use for as long as its payment is undecided,
// not just its 15-minute hold: a payment can still go through after its hold (a slow bank check, Klarna), and the late-payment step
// books it. Paid settles the use; failed, cancelled or replaced lets it go. A reservation whose hold ended over GRACE_MINUTES ago
// (its buyer has walked away) is `releasable`: Pay ends that booking on demand when it needs the coupon (start.mts, tidy.mts
// endLapsed), so a one-use coupon is never used twice and is blocked at most for the hold and the grace hour, without a faster tidy-up.

/** How a limited coupon stands for the next buyer (pure: couponUses.test.mts). */
export type CouponState = 'free' | 'release' | 'in_use' | 'used_up'
export function couponState(c: { limit: number | null; used: number; reserved: number; releasable: number }): CouponState {
  if (c.limit === null) return 'free'
  if (c.used >= c.limit) return 'used_up' // paid uses fill it
  if (c.used + c.reserved >= c.limit) return 'in_use' // someone is still paying with it (their hold, or its grace hour)
  if (c.used + c.reserved + c.releasable >= c.limit) return 'release' // free once Pay ends a booking its buyer walked away from
  return 'free'
}

/**
 * The bookings holding a use of a coupon, as SQL (an int): `which` 'reserved' (their hold running, or ended within the grace hour),
 * 'releasable' (ended over the grace hour ago) or 'all'. `coupon`: the coupon's id (a column or a value); `own`: the SHA-256 of the
 * asker's own attempt key, left out (the basket of someone whose own payment holds it).
 */
export function couponHoldsSql(coupon: SQL, which: 'reserved' | 'releasable' | 'all', own: string | null = null): SQL<number> {
  const grace = sql`now() - make_interval(mins => ${GRACE_MINUTES})`
  const when = which === 'reserved' ? sql`and p.hold_expires_at > ${grace}` : which === 'releasable' ? sql`and p.hold_expires_at <= ${grace}` : sql``
  return sql<number>`(select count(distinct p.id)::int from public.payments p join public.orders o on o.payment_id = p.id
    where o.coupon_id = ${coupon} and p.status = 'pending' ${when}
      ${own ? sql`and encode(sha256(convert_to(p.idempotency_key, 'UTF8')), 'hex') is distinct from ${own}` : sql``})`
}

/** The bookings walked away from that hold a use of this coupon, oldest first: what Pay ends to free it. */
export const releasableHolders = (db: typeof Db, couponId: string) =>
  db.execute<{ id: string; ref: string; intent: string | null }>(sql`
    select p.id, p.ref, p.stripe_payment_intent_id intent from public.payments p join public.orders o on o.payment_id = p.id
    where o.coupon_id = ${couponId}::uuid and p.status = 'pending' and p.hold_expires_at <= now() - make_interval(mins => ${GRACE_MINUTES})
    group by p.id order by min(p.hold_expires_at)`)
