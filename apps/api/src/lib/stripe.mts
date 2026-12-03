import { TRPCError } from '@trpc/server'
import Stripe from 'stripe'

// The one Stripe client for the API (card payments, refunds, Connect onboarding and payouts). Server only: the secret key never
// leaves the API, and the browser uses Stripe.js with the publishable key (M4-21). Like lib/supabase.mts it is null when Stripe
// isn't set up, so the API still starts and every payment feature says so instead of crashing.
//
// Keys come from STRIPE_SECRET_KEY: a secret key (sk_…) or, preferably on the live site, a restricted key (rk_…) with only the
// permissions we use (Stripe's advice). Three rules keep test and live money apart; a key that breaks one leaves Stripe off with
// one log line saying why (the key itself is never logged):
//   - a live key is used only on the live site (Vercel Production), so a copy on a laptop or a preview can't take real money;
//   - the live site never runs on a test key, so it can't take pretend payments by mistake;
//   - the variable must hold a secret or restricted key, never the publishable key (pk_…).

// Stripe's API version, pinned: the version this library was built for (stripe 23.2.0). Without it a library upgrade would
// silently change how every payment call behaves. Moving it is its own, tested change; Stripe's webhook endpoints must be set
// to the same version (M4-12).
export const STRIPE_API_VERSION = '2026-11-18.endive' as const

export type StripeMode = 'test' | 'live' | 'off'

/** Which Stripe the API is on, and why it is off. Worked out from the key's prefix, never its value. */
// the live site is only ever Vercel Production: never worked out from NODE_ENV, so a copy run anywhere else with
// NODE_ENV=production (a local production build, a server of its own) can't take real money with a live key
const liveDeployment = process.env.VERCEL_ENV === 'production'

export function stripeSetup(key = process.env.STRIPE_SECRET_KEY?.trim(), liveSite = liveDeployment): { mode: StripeMode; problem: string | null } {
  if (!key) return { mode: 'off', problem: null }
  const kind = /^(sk|rk)_(test|live)_/.exec(key)
  if (!kind) return { mode: 'off', problem: 'STRIPE_SECRET_KEY must be a secret key (sk_…) or a restricted key (rk_…), not the publishable key.' }
  const live = kind[2] === 'live'
  if (live && !liveSite) return { mode: 'off', problem: 'A live Stripe key is only used on the live site, so this copy can’t take real payments. Use a test key here.' }
  if (!live && liveSite) return { mode: 'off', problem: 'The live site needs a live Stripe key; a test key would take pretend payments.' }
  return { mode: live ? 'live' : 'test', problem: null }
}

const setup = stripeSetup()
if (setup.problem) console.warn(`Stripe is off: ${setup.problem}`)

export const stripeMode: StripeMode = setup.mode

export const stripe: Stripe | null =
  setup.mode === 'off'
    ? null
    : new Stripe(process.env.STRIPE_SECRET_KEY!.trim(), {
        apiVersion: STRIPE_API_VERSION,
        // Stripe adds an idempotency key to its own retries, so a retried request is never done twice
        maxNetworkRetries: 2,
        // a web request can't wait Stripe's default 80 seconds
        timeout: 20_000,
        appInfo: { name: 'Read Training' },
        typescript: true,
      })

/** For payment code: the Stripe client, or a clear refusal while online payments aren't set up. */
export function requireStripe(): Stripe {
  if (!stripe) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'Online payments aren’t set up yet.' })
  return stripe
}
