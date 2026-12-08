// Klarna ("Pay in 3", M4-52, plan B12): offered at checkout when Admin › Financial settings has it on and what the learner pays is
// from its minimum (£70 until changed) up to Klarna's own UK limit. One rule, read by the price quote (the basket's pay-later note,
// the checkout's payment form) and by Pay (checkout.start), so the form never offers what Pay would refuse. Its fee (6% until
// changed) is frozen on each order when Pay is pressed (admin/money.mts feeFor 'bnpl').

/** Klarna's own most for "Pay in 3" in the UK (Stripe's Klarna page: £1 to £8,000). */
export const KLARNA_MAX_PENCE = 800_000

export type PayLater = { minPence: number; maxPence: number } | null

/** Klarna as the settings have it: from what amount to what amount, or null when it is switched off. */
export const payLaterOf = (f: { bnplOn: boolean; bnplMinPence: number }): PayLater =>
  f.bnplOn ? { minPence: Math.max(100, f.bnplMinPence), maxPence: KLARNA_MAX_PENCE } : null

/** Can this amount (what Klarna would be asked for, in pence) be paid with Klarna? */
export const klarnaFits = (p: PayLater, pence: number) => p !== null && pence >= p.minPence && pence <= p.maxPence
