// The coupon-guess limit (couponTries, D1b), counted in this copy's memory (no Upstash in tests): 20 codes per connection in
// 10 minutes, every new code counts, a code already answered isn't counted again, and one connection never uses up another's.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

// count in memory, whatever the machine's environment holds
for (const k of ['KV_REST_API_URL', 'KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']) delete process.env[k]
const { LIMITS, allowed, markAnswered, wasAnswered } = await import('./rateLimit.mjs')

// what checkout.quote does with a code: a code already answered goes ahead uncounted; a new one is counted, and marked once allowed
async function tryCode(ip: string, code: string) {
  if (await wasAnswered('couponTries', ip, code)) return true
  if (!(await allowed('couponTries', ip))) return false
  await markAnswered('couponTries', ip, code)
  return true
}

describe('couponTries', () => {
  it('is 20 codes in 10 minutes', () => {
    assert.equal(LIMITS.couponTries.requests, 20)
    assert.equal(LIMITS.couponTries.window, '10 m')
  })

  it('allows 20 different codes, then refuses the 21st', async () => {
    const ip = '203.0.113.1'
    for (let i = 1; i <= 20; i++) assert.equal(await tryCode(ip, `GUESS${i}`), true, `code ${i}`)
    assert.equal(await tryCode(ip, 'GUESS21'), false)
  })

  it('a refused code is refused again, and leaves no mark', async () => {
    const ip = '203.0.113.1' // already at the limit above
    assert.equal(await tryCode(ip, 'GUESS21'), false)
    assert.equal(await wasAnswered('couponTries', ip, 'GUESS21'), false)
  })

  it('a code already answered still works after the limit (a basket asking its price again)', async () => {
    assert.equal(await tryCode('203.0.113.1', 'GUESS5'), true)
  })

  it('the same code asked again and again counts once', async () => {
    const ip = '203.0.113.2'
    for (let i = 0; i < 50; i++) assert.equal(await tryCode(ip, 'SAVE10'), true)
    for (let i = 1; i <= 19; i++) assert.equal(await tryCode(ip, `OTHER${i}`), true, `code ${i}`) // 19 more new codes: 20 in all
    assert.equal(await tryCode(ip, 'OTHER20'), false)
  })

  it('each connection has its own count', async () => {
    assert.equal(await tryCode('203.0.113.3', 'GUESS21'), true)
    assert.equal(await wasAnswered('couponTries', '203.0.113.3', 'GUESS5'), false)
  })

  it('a connection with no address shares one count, never skipping the limit', async () => {
    for (let i = 1; i <= 20; i++) assert.equal(await tryCode('', `NOIP${i}`), true)
    assert.equal(await tryCode('', 'NOIP21'), false)
    assert.equal(await tryCode(null as unknown as string, 'NOIP22'), false) // null is the same "unknown" connection
  })
})
