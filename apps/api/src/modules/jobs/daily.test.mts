import { strict as assert } from 'node:assert'
import { afterEach, describe, it } from 'node:test'

import { cleanError, dailyJobCron, runDaily, storeLease, type DailyStep, type KvLike } from './daily.mjs'

// a stand-in database: records the activity lines written (logActivity's insert().values())
const fakeDb = () => {
  const logged: Record<string, unknown>[] = []
  return { logged, conn: { insert: () => ({ values: async (v: Record<string, unknown>) => void logged.push(v) }) } as never }
}
// a stand-in store with SET NX EX and the compare-and-delete script; expire() plays the lease running out
const fakeStore = () => {
  const data = new Map<string, string>()
  const store: KvLike & { data: Map<string, string>; expire: (key: string) => void } = {
    data,
    expire: (key) => void data.delete(key),
    set: async (key, value, opts) => {
      if (opts.nx && data.has(key)) return null
      data.set(key, value)
      return 'OK'
    },
    eval: async (_script, keys, args) => {
      if (data.get(keys[0]) === args[0]) return data.delete(keys[0]) ? 1 : 0
      return 0
    },
  }
  return store
}
const step = (name: string, run: DailyStep['run']): DailyStep => ({ name, label: `Step ${name}`, run })
const ok = (name: string, seen: string[]) => step(name, async () => (seen.push(name), { done: 1 }))
const boom = (name: string, seen: string[], message = 'Stripe could not be reached') => step(name, async () => (seen.push(name), Promise.reject(new Error(message))))
const free = { lease: null } // no store: runs as without one

describe('runDaily: each step on its own', () => {
  it('runs every step in order', async () => {
    const seen: string[] = []
    const { conn, logged } = fakeDb()
    const run = await runDaily([ok('a', seen), ok('b', seen), ok('c', seen)], { conn, ...free })
    assert.deepEqual(seen, ['a', 'b', 'c'])
    assert.deepEqual(run.steps.map((o) => o.status), ['done', 'done', 'done'])
    assert.equal(run.busy, false)
    assert.equal(logged.length, 0, 'a good run writes no log line')
  })
  it('a step that throws: the next ones still run, and the failure is one Important log line with its step and reason', async () => {
    const seen: string[] = []
    const { conn, logged } = fakeDb()
    const run = await runDaily([ok('a', seen), boom('b', seen), ok('c', seen)], { conn, ...free })
    assert.deepEqual(seen, ['a', 'b', 'c'])
    assert.deepEqual(run.steps.map((o) => o.status), ['done', 'failed', 'done'])
    assert.equal(run.steps[1].error, 'Stripe could not be reached')
    assert.equal(logged.length, 1)
    assert.equal(logged[0].action, 'system.job_step_failed')
    assert.equal(logged[0].targetId, 'b')
    assert.deepEqual(logged[0].metadata, { reason: 'Step b: Stripe could not be reached' })
  })
  it('a log line that can’t be written never stops the run', async () => {
    const seen: string[] = []
    const conn = { insert: () => ({ values: async () => Promise.reject(new Error('database down')) }) } as never
    const run = await runDaily([boom('a', seen), ok('b', seen)], { conn, ...free })
    assert.deepEqual(run.steps.map((o) => o.status), ['failed', 'done'])
  })
  it('once the time budget is spent, no further step starts, and the skipped one is logged as Important', async () => {
    const seen: string[] = []
    let clock = 0
    const slow = step('slow', async () => ((clock += 300), seen.push('slow'), {}))
    const { conn, logged } = fakeDb()
    const run = await runDaily([slow, ok('next', seen)], { conn, budgetMs: 240, now: () => clock, ...free })
    assert.deepEqual(seen, ['slow'])
    assert.deepEqual(run.steps.map((o) => o.status), ['done', 'skipped'])
    assert.match(run.steps[1].error ?? '', /out of time/)
    assert.equal(logged.length, 1)
    assert.equal(logged[0].targetId, 'next')
    assert.match(String((logged[0].metadata as { reason: string }).reason), /^Step next: skipped: out of time/)
  })
  it('each step is given when the budget ends', async () => {
    let given: Date | null = null
    const { conn } = fakeDb()
    await runDaily([step('a', async (_c, until) => ((given = until), {}))], { conn, budgetMs: 1000, now: () => 5000, ...free })
    assert.equal((given as Date | null)?.getTime(), 6000)
  })
  it('a failure that quotes an email address is logged without it', async () => {
    const seen: string[] = []
    const { conn, logged } = fakeDb()
    const run = await runDaily([boom('a', seen, 'duplicate key for jane.doe+x@example.co.uk (taken)')], { conn, ...free })
    assert.equal(run.steps[0].error, 'duplicate key for [email] (taken)')
    assert.equal((logged[0].metadata as { reason: string }).reason, 'Step a: duplicate key for [email] (taken)')
  })
})

describe('cleanError', () => {
  it('replaces every email address and keeps the rest', () => assert.equal(cleanError('a@b.com and "c.d@e.org": failed'), '[email] and "[email]": failed'))
  it('cuts at 500 characters', () => assert.equal(cleanError('x'.repeat(600)).length, 500))
  it('leaves text with no address alone', () => assert.equal(cleanError('Stripe could not be reached'), 'Stripe could not be reached'))
})

describe('the lease: one run at a time', () => {
  it('a second run while the lease is held stops at once: no step runs, no log line', async () => {
    const store = fakeStore()
    const lease = storeLease(store, 'k')!
    assert.equal(await lease.take('someone-else'), true)
    const seen: string[] = []
    const { conn, logged } = fakeDb()
    const run = await runDaily([ok('a', seen)], { conn, lease })
    assert.equal(run.busy, true)
    assert.deepEqual(seen, [])
    assert.equal(logged.length, 0)
    assert.equal(store.data.get('k'), 'someone-else', 'the other run’s lease is left alone')
  })
  it('a run takes the lease and gives it back when done', async () => {
    const store = fakeStore()
    const lease = storeLease(store, 'k')!
    let during: string | undefined
    const { conn } = fakeDb()
    const run = await runDaily([step('a', async () => ((during = store.data.get('k')), {}))], { conn, lease })
    assert.equal(run.busy, false)
    assert.ok(during, 'held while the steps run')
    assert.equal(store.data.has('k'), false, 'released afterwards')
  })
  it('released even when a step fails', async () => {
    const store = fakeStore()
    const { conn } = fakeDb()
    await runDaily([boom('a', [])], { conn, lease: storeLease(store, 'k') })
    assert.equal(store.data.has('k'), false)
  })
  it('once the lease runs out, another run can go', async () => {
    const store = fakeStore()
    const lease = storeLease(store, 'k')!
    await lease.take('a-run-that-died')
    store.expire('k')
    const seen: string[] = []
    const { conn } = fakeDb()
    const run = await runDaily([ok('a', seen)], { conn, lease })
    assert.equal(run.busy, false)
    assert.deepEqual(seen, ['a'])
  })
  it('a run never deletes another run’s lease (ours ran out and someone took it)', async () => {
    const store = fakeStore()
    const lease = storeLease(store, 'k')!
    const { conn } = fakeDb()
    // our run: while its step runs, its lease runs out and another run takes it
    await runDaily([step('a', async () => (store.expire('k'), await lease.take('the-next-run'), {}))], { conn, lease })
    assert.equal(store.data.get('k'), 'the-next-run')
  })
  it('the store out of reach: the run goes ahead', async () => {
    const lease = { take: async () => Promise.reject(new Error('WRONGPASS')), release: async () => undefined }
    const seen: string[] = []
    const { conn } = fakeDb()
    const run = await runDaily([ok('a', seen)], { conn, lease })
    assert.equal(run.busy, false)
    assert.deepEqual(seen, ['a'])
  })
  it('no store set up: no lease (runs as before)', () => assert.equal(storeLease(null, 'k'), null))
})

describe('dailyJobCron: who can start it', () => {
  const env = { secret: process.env.CRON_SECRET, vercel: process.env.VERCEL_ENV }
  afterEach(() => {
    if (env.secret === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = env.secret
    if (env.vercel === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = env.vercel
  })
  const call = async (authorization: string | undefined, steps: DailyStep[], { db = fakeDb(), lease = null as ReturnType<typeof storeLease> } = {}) => {
    const res = { code: 0, body: null as unknown, headers: {} as Record<string, string>, setHeader(k: string, v: string) { this.headers[k] = v }, status(c: number) { this.code = c; return this }, json(b: unknown) { this.body = b; return this } }
    await dailyJobCron({ headers: { authorization } } as never, res as never, { steps, conn: db.conn, lease })
    return Object.assign(res, { logged: db.logged })
  }
  it('no secret set: 503, nothing runs', async () => {
    delete process.env.CRON_SECRET
    process.env.VERCEL_ENV = 'production'
    const seen: string[] = []
    assert.equal((await call('Bearer x', [ok('a', seen)])).code, 503)
    assert.deepEqual(seen, [])
  })
  it('a wrong or missing secret: 401, nothing runs', async () => {
    process.env.CRON_SECRET = 'right-secret'
    process.env.VERCEL_ENV = 'production'
    const seen: string[] = []
    assert.equal((await call('Bearer wrong', [ok('a', seen)])).code, 401)
    assert.equal((await call(undefined, [ok('a', seen)])).code, 401)
    assert.deepEqual(seen, [])
  })
  it('the right secret anywhere but Production: 403, nothing runs', async () => {
    process.env.CRON_SECRET = 'right-secret'
    const seen: string[] = []
    for (const where of ['preview', 'development', undefined]) {
      if (where) process.env.VERCEL_ENV = where
      else delete process.env.VERCEL_ENV
      assert.equal((await call('Bearer right-secret', [ok('a', seen)])).code, 403)
    }
    assert.deepEqual(seen, [])
  })
  it('the right secret on Production: every step runs, 200; one failed: still all run, 500, logged', async () => {
    process.env.CRON_SECRET = 'right-secret'
    process.env.VERCEL_ENV = 'production'
    const seen: string[] = []
    const good = await call('Bearer right-secret', [ok('a', seen), ok('b', seen)])
    assert.equal(good.code, 200)
    assert.equal(good.headers['Cache-Control'], 'no-store')
    assert.equal(good.logged.length, 0)
    const bad = await call('Bearer right-secret', [step('x', async () => { throw new Error('boom') }), ok('c', seen)])
    assert.equal(bad.code, 500)
    assert.deepEqual(seen, ['a', 'b', 'c'])
    assert.equal(bad.logged.length, 1, 'the failed step written to the (stand-in) activity log')
  })
  it('already running (the lease held): 200, busy, nothing runs', async () => {
    process.env.CRON_SECRET = 'right-secret'
    process.env.VERCEL_ENV = 'production'
    const store = fakeStore()
    const lease = storeLease(store, 'k')!
    await lease.take('another-run')
    const seen: string[] = []
    const res = await call('Bearer right-secret', [ok('a', seen)], { lease })
    assert.equal(res.code, 200)
    assert.deepEqual(res.body, { busy: true, steps: [] })
    assert.deepEqual(seen, [])
  })
})
