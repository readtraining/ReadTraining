import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

import { STOP_WORDS, transferKey, transferStep, type TransferApi } from './payouts.mjs'

// System review S3 (30 Dec): a payout is sent once whatever Stripe answers. Stripe stands in here, so nothing reaches it.
const w = { id: 'po-1', ref: 'PO-2027-000001', amountPence: 120000, account: 'acct_1' }
const ours = { id: 'tr_ours', metadata: { payout_id: 'po-1' }, reversed: false }
const err = (type: string, statusCode?: number, message = 'x') => Object.assign(new Error(message), { type, statusCode })

// a stand-in for Stripe's transfers: what `list` answers (or throws), what `create` answers (or throws), and every create made
function stripe(o: { list?: unknown[] | Error; create?: unknown | Error }) {
  const creates: { key: string }[] = []
  const api = {
    transfers: {
      list: async () => {
        if (o.list instanceof Error) throw o.list
        return { data: o.list ?? [] }
      },
      create: async (_params: unknown, opts: { idempotencyKey: string }) => {
        creates.push({ key: opts.idempotencyKey })
        if (o.create instanceof Error) throw o.create
        return o.create ?? { id: 'tr_new', metadata: { payout_id: 'po-1' }, reversed: false }
      },
    },
  } as unknown as TransferApi
  return { api, creates }
}

describe('transferStep: look first, then make one', () => {
  it('a transfer already made for this payout is used, and none is made', async () => {
    const s = stripe({ list: [ours] })
    const out = await transferStep(s.api, w, 'payout-po-1')
    assert.ok('transfer' in out && out.found && out.transfer.id === 'tr_ours')
    assert.equal(s.creates.length, 0)
  })
  it('a reversed one, or another payout’s, is not ours: one is made', async () => {
    const s = stripe({ list: [{ ...ours, reversed: true }, { id: 'tr_other', metadata: { payout_id: 'po-2' }, reversed: false }] })
    const out = await transferStep(s.api, w, 'payout-po-1')
    assert.ok('transfer' in out && !out.found)
    assert.deepEqual(s.creates, [{ key: 'payout-po-1' }])
  })
  it('S3: the look-up failing stops the send, and nothing is made (never "none found")', async () => {
    const s = stripe({ list: err('StripeConnectionError') })
    const out = await transferStep(s.api, w, 'payout-po-1')
    assert.ok('stop' in out && out.stop === 'unchecked')
    assert.equal(s.creates.length, 0)
  })
  it('S3: Stripe’s own 5xx is unsure (it may have made it), never a refusal', async () => {
    for (const e of [err('StripeAPIError', 500), err('StripeAPIError'), err('StripeInvalidRequestError', 503)]) {
      const out = await transferStep(stripe({ create: e }).api, w, 'payout-po-1')
      assert.ok('stop' in out && out.stop === 'unsure', String(e))
    }
  })
  it('a refusal (Stripe answered no) is refused; no answer at all, or too many requests, is later', async () => {
    const refused = await transferStep(stripe({ create: err('StripeInvalidRequestError', 400, 'Insufficient funds') }).api, w, 'payout-po-1')
    assert.ok('stop' in refused && refused.stop === 'refused' && refused.message === 'Insufficient funds')
    for (const e of [err('StripeConnectionError'), err('StripeRateLimitError', 429)]) {
      const out = await transferStep(stripe({ create: e }).api, w, 'payout-po-1')
      assert.ok('stop' in out && out.stop === 'later', String(e))
    }
  })
})

describe('transferKey: the same key for the same attempt, never from the clock', () => {
  it('first, after refusals, and after a 5xx since the last refusal', () => {
    assert.equal(transferKey('po-1', { refusals: 0, unsureLogId: null }), 'payout-po-1')
    assert.equal(transferKey('po-1', { refusals: 2, unsureLogId: null }), 'payout-po-1-2')
    assert.equal(transferKey('po-1', { refusals: 2, unsureLogId: '981' }), 'payout-po-1-again-981')
  })
})

// The review's sequence, step by step, with one Stripe that remembers what it made: a 5xx after it made the transfer, then the
// retry's look-up failing, then a look-up that works. One transfer in all.
describe('S3: Stripe answers 500 on a transfer it made', () => {
  it('the retry with a failed look-up makes nothing; the next one adopts the transfer', async () => {
    const made: unknown[] = []
    let listFails = false
    let creates = 0
    const api = {
      transfers: {
        list: async () => {
          if (listFails) throw err('StripeConnectionError')
          return { data: made }
        },
        create: async () => {
          creates++
          made.push(ours)
          throw err('StripeAPIError', 500)
        },
      },
    } as unknown as TransferApi
    const first = await transferStep(api, w, transferKey('po-1', { refusals: 0, unsureLogId: null }))
    assert.ok('stop' in first && first.stop === 'unsure')
    listFails = true
    const second = await transferStep(api, w, transferKey('po-1', { refusals: 0, unsureLogId: '981' }))
    assert.ok('stop' in second && second.stop === 'unchecked')
    listFails = false
    const third = await transferStep(api, w, transferKey('po-1', { refusals: 0, unsureLogId: '981' }))
    assert.ok('transfer' in third && third.found && third.transfer.id === 'tr_ours')
    assert.equal(creates, 1)
  })
  it('a 500 where Stripe made nothing: the next send makes one, with the key named by the error’s log line', async () => {
    const s = stripe({ list: [] })
    const out = await transferStep(s.api, w, transferKey('po-1', { refusals: 0, unsureLogId: '981' }))
    assert.ok('transfer' in out && !out.found)
    assert.deepEqual(s.creates, [{ key: 'payout-po-1-again-981' }])
  })
})

// System review S7 with the system check's C3: a payout claimed after a 5xx whose provider is then suspended only looks; it never makes one
describe('C3: a suspended provider’s claimed payout only looks', () => {
  it('found: the transfer Stripe made is recorded, nothing is made', async () => {
    const s = stripe({ list: [ours] })
    const out = await transferStep(s.api, w, 'payout-po-1-again-981', { create: false })
    assert.ok('transfer' in out && out.found)
    assert.equal(s.creates.length, 0)
  })
  it('none: nothing is made (the router holds it as suspended)', async () => {
    const s = stripe({ list: [] })
    const out = await transferStep(s.api, w, 'payout-po-1-again-981', { create: false })
    assert.ok('stop' in out && out.stop === 'none')
    assert.equal(s.creates.length, 0)
  })
  it('the look-up failing: stopped, nothing made', async () => {
    const s = stripe({ list: err('StripeConnectionError') })
    const out = await transferStep(s.api, w, 'payout-po-1-again-981', { create: false })
    assert.ok('stop' in out && out.stop === 'unchecked')
    assert.equal(s.creates.length, 0)
  })
})

// QA (S3): Stripe's own message ends with a full stop; the sentence never reads ".."
describe('the refusal words', () => {
  it('drop Stripe’s trailing full stop', () => {
    assert.equal(STOP_WORDS.refused('Insufficient funds in your Stripe balance.'), 'Stripe didn’t send it: Insufficient funds in your Stripe balance. Fix that, then send it again.')
    assert.equal(STOP_WORDS.refused('No such destination'), 'Stripe didn’t send it: No such destination. Fix that, then send it again.')
    assert.equal(STOP_WORDS.refused(undefined), 'Stripe didn’t send it: refused. Fix that, then send it again.')
  })
})
