import { Ratelimit } from '@upstash/ratelimit'
import { Redis } from '@upstash/redis'

// Rate limits, counted in Upstash Redis (the Vercel integration's KV_REST_API_URL / KV_REST_API_TOKEN) so a limit holds across
// every copy of the API Vercel runs. Where those aren't set (a development copy without them) each copy counts in its own
// memory, so the limits still apply there. Keys are kept apart per deployment (production, preview, development).
//
// The Vercel Firewall already caps each IP at 300 API requests a minute before anything reaches us; these are the precise
// limits behind it: the same cap in the code (`api`, in case the firewall rule is changed) and tighter ones on actions that
// send emails, create records or hand out upload links.
type Window = `${number} ${'s' | 'm' | 'h' | 'd'}`
export const LIMITS = {
  // a learner asking for or withdrawing a refund (M5-11): enough for real use, too few to flood a provider with bells
  refundRequest: { requests: 10, window: '1 h', message: 'Too many refund requests in a short time. Please wait and try again later.' },
  api: { requests: 300, window: '1 m', message: 'Too many requests. Please wait a minute and try again.' },
  publicForm: { requests: 5, window: '10 m', message: 'Too many messages from this connection. Please wait a few minutes and try again.' },
  // the "we have your enquiry" email, per address it goes to (M5-31): the form takes any address, so nobody's inbox can be flooded
  enquiryEmail: { requests: 5, window: '1 d', message: 'Too many enquiries from this email address today.' },
  providerApply: { requests: 5, window: '1 h', message: 'Too many applications in a short time. Please wait and try again later.' },
  businessCreate: { requests: 5, window: '1 h', message: 'Too many business accounts in a short time. Please wait and try again later.' },
  adminInvite: { requests: 20, window: '1 h', message: 'Too many invites in a short time. Please wait and try again later.' },
  teamInvite: { requests: 30, window: '1 h', message: 'Too many invites in a short time. Please wait and try again later.' },
  uploadHour: { requests: 30, window: '1 h', message: 'Too many uploads in a short time. Please wait a little and try again.' },
  uploadDay: { requests: 100, window: '1 d', message: 'You have reached today’s upload limit. Please try again tomorrow.' },
  closure: { requests: 5, window: '1 h', message: 'Too many requests in a short time. Please wait and try again later.' },
  setPassword: { requests: 5, window: '1 h', message: 'Too many tries in a short time. Please wait and try again later.' },
  // adding a saved card (M4-43): a few an hour per person, so Account › Payment methods can't be used to try stolen cards
  cardAdd: { requests: 5, window: '1 h', message: 'You’ve added several cards in a short time. Please wait a while and try again.' },
  plans: { requests: 30, window: '1 h', message: 'Too many new price plans in a short time. Please wait and try again later.' },
  // coupon codes tried, per connection (checkout.quote): every new code counts, right or wrong, so trying codes until one works
  // gains nothing; a code already tried isn't counted again, so a basket asking for its price again never reaches the limit
  couponTries: { requests: 20, window: '10 m', message: 'Too many tries. Please wait a few minutes and try again.' },
  // starting a payment (checkout.start), per connection: its own count, not the public forms' 5, so a learner trying another card
  // or an office behind one connection isn't stopped, while a script trying cards still is (plan B16)
  checkoutStart: { requests: 20, window: '10 m', message: 'Too many payment attempts from this connection. Please wait a few minutes and try again.' },
  // the pay page's writes (M5-38: filling in learners, Pay), per connection: a customer retrying a card isn't stopped, a script is
  payLink: { requests: 20, window: '10 m', message: 'Too many tries from this connection. Please wait a few minutes and try again.' },
  // a payment link resent (per booking, the payment-links plan) and orders taken by hand (per person: the provider's New order, our
  // team's payment link and Book for a customer): outside review #4, 22 Dec
  linkResend: { requests: 5, window: '1 d', message: 'This link has been resent 5 times today. Try again tomorrow, or cancel it and take the order again.' },
  orderCreate: { requests: 30, window: '1 h', message: 'Too many orders in a short time. Please wait a little and try again.' },
  // the cancelled date's choice page (M5-41): reading it and choosing
  dateChoice: { requests: 20, window: '10 m', message: 'Too many tries from this connection. Please wait a few minutes and try again.' },
  // "Set your password" on a guest's booking page (M4-55): each sends an email, so a few an hour per connection
  bookingPassword: { requests: 3, window: '1 h', message: 'We’ve sent this email a few times already. Check your inbox (and spam), or try again in an hour.' },
  // a lapsed booking's page asking for it to be settled (F5), per booking: Stripe is asked about it at most once a minute
  bookingSettle: { requests: 1, window: '1 m', message: 'Still checking this booking. Try again in a minute.' },
} as const satisfies Record<string, { requests: number; window: Window; message: string }>
export type LimitName = keyof typeof LIMITS

const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL
const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN
const redis = url && token ? new Redis({ url, token }) : null
const deployment = process.env.VERCEL_ENV ?? (process.env.NODE_ENV === 'production' ? 'production' : 'development')
/** The same Upstash store and per-deployment key prefix, for other short-lived shared state (the daily job's lease, M5-48). Null
 *  when no store is set up (local, a test copy). */
export const kv = redis
export const kvPrefix = `rt:${deployment}`

const MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }
const windowMs = (w: Window) => {
  const [n, unit] = w.split(' ') as [string, keyof typeof MS]
  return Number(n) * MS[unit]
}

// Upstash: one sliding-window limiter per rule, made on first use. ephemeralCache remembers callers already over the limit, so
// they cost no Redis call until their window ends.
const limiters = new Map<LimitName, Ratelimit>()
const upstash = (name: LimitName) => {
  let l = limiters.get(name)
  if (!l) {
    const { requests, window } = LIMITS[name]
    l = new Ratelimit({ redis: redis!, limiter: Ratelimit.slidingWindow(requests, window), prefix: `rt:${deployment}:${name}`, ephemeralCache: new Map(), analytics: false })
    limiters.set(name, l)
  }
  return l
}

// Without Upstash: a fixed window per key, in this copy's memory (old windows are dropped as they are passed)
const memory = new Map<string, { count: number; ends: number }>()
const inMemory = (name: LimitName, key: string, cost: number) => {
  const now = Date.now()
  const id = `${name}:${key}`
  const w = memory.get(id)
  if (!w || w.ends <= now) {
    if (memory.size > 50_000) for (const [k, v] of memory) if (v.ends <= now) memory.delete(k)
    memory.set(id, { count: cost, ends: now + windowMs(LIMITS[name].window) })
    return cost <= LIMITS[name].requests
  }
  w.count += cost
  return w.count <= LIMITS[name].requests
}

// Things already answered, for a limit that counts each different thing once (coupon codes). A thing is marked only after its
// request was counted and allowed (markAnswered), and a mark is never taken back: so a thing is answered only when its own
// request was counted, or one before it was. Two copies sent at the same moment are each counted; a refused one leaves no mark.
// Without Upstash, in this copy's memory.
const answered = new Map<string, number>() // id → when the mark ends
const answeredId = (name: LimitName, key: string | null | undefined, item: string) => `rt:${deployment}:${name}:answered:${key || 'unknown'}:${item}`

/** True when `key` (an IP address) was already allowed `item` (a coupon code) within `name`'s window: a repeat, not counted again. */
export async function wasAnswered(name: LimitName, key: string | null | undefined, item: string): Promise<boolean> {
  const id = answeredId(name, key, item)
  const inMemory = () => (answered.get(id) ?? 0) > Date.now()
  if (!redis) return inMemory()
  try {
    return (await redis.get(id)) !== null
  } catch (e) {
    console.error(`rate limit ${name}: counter unavailable, counting in memory (${e instanceof Error ? e.message.split('\n')[0] : 'error'})`)
    return inMemory()
  }
}

/** Marks `item` as allowed for `key` until `name`'s window ends. Call it only after `allowed` said yes for this request. */
export async function markAnswered(name: LimitName, key: string | null | undefined, item: string): Promise<void> {
  const id = answeredId(name, key, item)
  const ms = windowMs(LIMITS[name].window)
  const now = Date.now()
  if (answered.size > 50_000) for (const [k, v] of answered) if (v <= now) answered.delete(k)
  answered.set(id, now + ms) // kept in memory too, so a broken Upstash token never loses a mark
  if (redis) await redis.set(id, 1, { px: ms }).catch((e) => console.error(`rate limit ${name}: counter unavailable, counting in memory (${e instanceof Error ? e.message.split('\n')[0] : 'error'})`))
}

/** True when `key` (an IP address or a user id) may go ahead under `name`, counting `cost` uses (the calls in one batched API
 *  request each count). Never throws: if Upstash can't be reached (down, or a
 *  wrong or rotated token) this copy's memory counts instead, so the limits still hold per server copy and nobody is locked out.
 *  The error is logged each time, so a broken token shows in the logs. */
export async function allowed(name: LimitName, key: string | null | undefined, cost = 1): Promise<boolean> {
  const k = key || 'unknown'
  if (!redis) return inMemory(name, k, cost)
  try {
    return (await upstash(name).limit(k, { rate: cost })).success
  } catch (e) {
    console.error(`rate limit ${name}: counter unavailable, counting in memory (${e instanceof Error ? e.message.split('\n')[0] : 'error'})`)
    return inMemory(name, k, cost)
  }
}
