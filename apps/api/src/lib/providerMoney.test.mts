import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'

import { transactionOf } from './providerMoney.mjs'

const line = (o: Partial<Parameters<typeof transactionOf>[0]>) => ({ id: '1', type: 'purchase' as const, on_day: '2026-12-21', gross: 10000, fee: 300, commission: 1940, earning: 7760, note: null, ref: 'RT-2026-000001', course: 'First Aid at Work', payout_ref: null, ...o })

describe('transactionOf: a ledger line as the provider reads it (M5-23, the brief’s nine columns)', () => {
  it('a sale: the full price, the card fee, net, the marketplace fee, the earning, the course, the booking', () => {
    const t = transactionOf(line({}))
    assert.deepEqual([t.grossPence, t.feePence, t.netPence, t.marketplaceFeePence, t.earningPence, t.description, t.reference], [10000, 300, 9700, 1940, 7760, 'First Aid at Work', 'RT-2026-000001'])
  })
  it('a refund: negative, its card fee £0 (never given back, M13)', () => {
    const t = transactionOf(line({ type: 'refund', gross: -10000, fee: 0, commission: -2000, earning: -8000 }))
    assert.equal(t.feePence, 0)
    assert.equal(t.netPence, -10000)
    assert.equal(t.earningPence, -8000)
  })
  it('a charge (Stripe’s dispute fee): no gross or card fee, the amount under the marketplace fee and the earning', () => {
    const t = transactionOf(line({ type: 'charge', gross: 0, fee: 0, commission: 2000, earning: -2000, note: 'Stripe dispute fee (dp_123)', ref: 'RT-2026-000001' }))
    assert.deepEqual([t.grossPence, t.feePence, t.netPence, t.marketplaceFeePence, t.earningPence, t.description], [null, null, null, 2000, -2000, 'Stripe’s dispute fee'])
  })
  it('an adjustment: our team’s note for the provider', () => assert.equal(transactionOf(line({ type: 'adjust', gross: 0, fee: 0, commission: 0, earning: 500, note: 'Goodwill for the venue mix-up', ref: null })).description, 'Goodwill for the venue mix-up'))
  it('a payout: the PO- reference, "Paid out to you", never Stripe’s transfer id, no marketplace fee', () => {
    const t = transactionOf(line({ type: 'payout', gross: 0, fee: 0, commission: 0, earning: -7760, note: 'Payout PO-2026-0001 (Stripe tr_123)', ref: null, course: null, payout_ref: 'PO-2026-0001' }))
    assert.deepEqual([t.reference, t.description, t.marketplaceFeePence, t.grossPence, t.earningPence], ['PO-2026-0001', 'Paid out to you', null, null, -7760])
  })
})
