import type Stripe from 'stripe'

import { sql } from '@readtraining/db'

import type { db as Db } from './db.mjs'
import { requireStripe, stripe } from './stripe.mjs'

// A learner's Stripe customer (M4-43, plan C1–C2): where Stripe keeps their saved cards, so card details never reach our site or
// servers; we keep only the customer's id (stripe_customers, API only: Stripe ids are private) and read the cards from Stripe when
// they are shown. One per learner, made the first time a signed-in learner opens the checkout or Account › Payment methods; its
// email follows the account's; deleted at Stripe, with its cards, when the account is closed (admin/closures.mts).

type Writer = Pick<typeof Db, 'execute'>
type Person = { email: string; name: string }

async function personOf(db: Writer, userId: string): Promise<Person | null> {
  const [p] = await db.execute<{ email: string | null; first: string | null; last: string | null }>(sql`
    select u.email, pr.first_name first, pr.last_name last from auth.users u left join public.profiles pr on pr.id = u.id where u.id = ${userId}::uuid`)
  return p?.email ? { email: p.email, name: `${p.first ?? ''} ${p.last ?? ''}`.trim() } : null
}

/** The learner's Stripe customer's id, if one was made (no call to Stripe). */
export async function savedCustomer(db: Writer, userId: string): Promise<string | null> {
  const [r] = await db.execute<{ id: string }>(sql`select stripe_customer_id id from public.stripe_customers where user_id = ${userId}::uuid`)
  return r?.id ?? null
}

/**
 * The learner's Stripe customer, made when there is none yet. Kept to the account: its email updated when the account's has
 * changed; one missing at Stripe (deleted there, or another Stripe account's: test and live differ) replaced. One per learner:
 * two calls at once make one (Stripe's idempotency key, then the table's one row per learner; a customer made by the losing call
 * is deleted again).
 */
export async function customerFor(db: Writer, userId: string): Promise<string> {
  const s = requireStripe()
  const person = await personOf(db, userId)
  if (!person) throw new Error('This account was not found.')
  const had = await savedCustomer(db, userId)
  if (had) {
    const c = await s.customers.retrieve(had).catch((e: Stripe.errors.StripeError) => (e?.code === 'resource_missing' ? null : Promise.reject(e)))
    if (c && !c.deleted) {
      if (c.email !== person.email) await s.customers.update(had, { email: person.email })
      return had
    }
    await db.execute(sql`delete from public.stripe_customers where user_id = ${userId}::uuid and stripe_customer_id = ${had}`)
  }
  const made = await s.customers.create(
    { email: person.email, ...(person.name ? { name: person.name } : {}), metadata: { user_id: userId } },
    { idempotencyKey: had ? `customer-${userId}-after-${had}` : `customer-${userId}` },
  )
  const [kept] = await db.execute<{ id: string }>(sql`
    insert into public.stripe_customers (user_id, stripe_customer_id) values (${userId}::uuid, ${made.id})
    on conflict (user_id) do nothing returning stripe_customer_id id`)
  if (kept) return kept.id
  // another call saved theirs first: theirs is the one; ours goes
  const theirs = await savedCustomer(db, userId)
  if (theirs && theirs !== made.id) await s.customers.del(made.id).catch(() => {})
  return theirs ?? made.id
}

/** Deletes a Stripe customer and the cards saved on it (an account closed). True when gone (or already gone). */
export async function forgetCustomer(customerId: string): Promise<boolean> {
  if (!stripe) return false
  try {
    await stripe.customers.del(customerId)
    return true
  } catch (e) {
    return (e as Stripe.errors.StripeError)?.code === 'resource_missing'
  }
}
