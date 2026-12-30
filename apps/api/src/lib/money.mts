// The money maths (Part B, B4): the payment fee comes off the gross first, ReadTraining's commission is a
// share of what is left (the net), and the provider keeps the rest. Whole pence throughout; rounding is half up, and the
// provider's part is always worked out last so the three parts add up to the gross exactly.
// Rates are basis points: 300 = 3%, 3000 = 30%.

export type Split = { grossPence: number; feePence: number; commissionPence: number; providerPence: number }

const part = (pence: number, bps: number) => Math.round((pence * bps) / 10000)

// A purchase: gross → fee, commission, provider.
export function splitOf(grossPence: number, feeBps: number, commissionBps: number): Split {
  const feePence = part(grossPence, feeBps)
  const commissionPence = part(grossPence - feePence, commissionBps)
  return { grossPence, feePence, commissionPence, providerPence: grossPence - feePence - commissionPence }
}

// VAT. Prices already include any VAT, so VAT is never added: a price is split into the VAT inside it. The provider is the
// seller and Read Training its booking and payment agent, so a course's VAT is the provider's, only when the provider is VAT
// registered, and on the full price the provider is paid (a discount Read Training pays for is still part of that price; HMRC
// VAT Notice 700/7). A VAT-registered provider's courses are taken as standard rated (20%): a course exempt from VAT (training
// by an eligible body) isn't supported yet, as providers only say whether they are registered.
export const VAT_RATE_BPS = 2000

/** The VAT inside a price that includes it, in whole pence, rounded half up: 20% VAT is a sixth of the price (£150 → £25.00). */
export function vatIn(pricePence: number, rateBps = VAT_RATE_BPS): number {
  return Math.round((pricePence * rateBps) / (10000 + rateBps))
}

// An order's money as the ledger keeps it: the split of the FULL price (the provider earns on it), and the part of that price Read
// Training paid as a discount (plan D4: a coupon or Skill Saver). The money that moved is gross − discount.
export type Money = Split & { discountPence: number }
const NOTHING: Money = { grossPence: 0, feePence: 0, commissionPence: 0, providerPence: 0, discountPence: 0 }

// Giving back `cashPence` of an order (a refund, a cancellation, a lost dispute), as negative numbers. The buyer paid
// gross − discount; giving back a share of that reverses the same share of the full-price split and of the discount, so the buyer
// gets exactly `cashPence`, the provider gives back their share of the full price (Read Training paid the discount, so it isn't
// the provider's to give back) and Read Training's discount is undone in proportion.
// The card fee is never given back (plan M13: Stripe keeps its fee when a payment is refunded), so it stays charged and comes off
// the provider's share: a full refund leaves the provider owing the fee, carried to their next payout.
// What has already been given back is passed in `already`; the last piece (all the money left) takes whatever is left of every
// part, so part refunds that add up to the whole reverse the purchase exactly, with no rounding drift. That includes an order the
// buyer paid nothing for (a 100% discount): its cancellation gives back £0 and still reverses the provider's share.
export function reversalOf(order: Money, cashPence: number, already: Money = NOTHING): Money {
  const paid = order.grossPence - order.discountPence
  const left = {
    cash: paid + (already.grossPence - already.discountPence),
    gross: order.grossPence + already.grossPence,
    discount: order.discountPence + already.discountPence,
    commission: order.commissionPence + already.commissionPence,
  }
  if (!Number.isInteger(cashPence) || cashPence < 0) throw new RangeError('not an amount to give back')
  if (cashPence > left.cash) throw new RangeError('more than is left to give back')
  let gross: number
  let discount: number
  let commission: number
  if (cashPence === left.cash) {
    // the last piece: everything that is left
    gross = left.gross
    discount = left.discount
    commission = left.commission
  } else {
    // a share (cashPence / paid) of the full price; the discount is the rest of it, never more than is left of the discount
    discount = Math.min(left.discount, Math.round((order.grossPence * cashPence) / paid) - cashPence)
    gross = cashPence + discount
    commission = Math.min(left.commission, Math.round((order.commissionPence * gross) / order.grossPence))
  }
  return { grossPence: -gross, discountPence: -discount, feePence: -0, commissionPence: -commission, providerPence: -(gross - commission) }
}

// Giving back one extra on its own (a learner's first aid, decided 14 Dec 2026): discounts only ever came off the places, so its
// refund is exactly its price from the full-price split, with no discount part: the provider gives back their share of that price
// and Read Training's discount stays as it was. When it is all that is left to give back, it is the last piece (reversalOf).
export function extraReversalOf(order: Money, cashPence: number, already: Money = NOTHING): Money {
  const left = { cash: order.grossPence - order.discountPence + (already.grossPence - already.discountPence), commission: order.commissionPence + already.commissionPence }
  if (!Number.isInteger(cashPence) || cashPence < 0) throw new RangeError('not an amount to give back')
  if (cashPence >= left.cash) return reversalOf(order, cashPence, already)
  const commission = Math.min(left.commission, Math.round((order.commissionPence * cashPence) / order.grossPence))
  return { grossPence: -cashPence, discountPence: -0, feePence: -0, commissionPence: -commission, providerPence: -(cashPence - commission) }
}

// The provider's part of an amount that may be given back (an open refund request or dispute), as reversalOf would take it from
// them: what a payout holds back until it is decided. Worked out on the full price, like the reversal.
export function providerShareOf(order: Money, cashPence: number): number {
  const paid = order.grossPence - order.discountPence
  return paid > 0 ? Math.round((cashPence * (order.grossPence - order.commissionPence)) / paid) : 0
}

// What a provider can be paid now: their ledger balance, less what is held back for open refund requests and disputes on their
// orders (the provider's share of each, as it would be reversed). Never below zero.
export function payable(balancePence: number, heldPence: number) {
  return Math.max(0, balancePence - heldPence)
}

export const pounds = (pence: number) => (pence / 100).toFixed(2)

/** An order that holds money to give back: paid, or part refunded. */
export const PAID = ['paid', 'part_refunded'] as const
/**
 * What can still be asked for on an order (pence): what the buyer paid, less what was given back, less what is already asked for (an
 * open refund) or held by an open dispute; nothing for an order that holds no money, never below 0 (a Stripe chargeback is recorded in
 * full even with a request open, STR-1). The ONE copy (architecture review L2): our team's money (admin moneyOf: refund, decide,
 * cancel) and the learner's refund rules (refundStanding) both use it, with the sums read by admin money's moneySums.
 */
export function leftOf(o: { status: string; paid: number; given: number; openRefunds: number; openDisputes: number }): number {
  return (PAID as readonly string[]).includes(o.status) ? Math.max(0, o.paid - o.given - o.openRefunds - o.openDisputes) : 0
}
