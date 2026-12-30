// Where a refund's money went, in words (M5-17, Q4): the refund-done email's and the learner's booking page's, from one rule. The page
// words the same keys in apps/web data/account.js refund.doneBy; lib/refundWords.test.mjs keeps the two lists alike.
//   stripe: all of it back to the card or Klarna account (Stripe's own timing)
//   mixed:  the wallet's share back in the wallet, the rest to the card
//   none:   all of it back in the wallet (paid from the wallet; or a few pence Read Training covered, never charged)
//   bank:   sent by bank transfer (a staff booking paid by invoice)
//   another: paid back by our team another way, after Stripe couldn't (Paid back another way)
//   dispute: settled by a dispute the bank decided for the customer (P3F-1): the bank already gave it back, so nothing was sent
//   closed_none / closed_mixed: the wallet's share went with the customer's closed account (J3; W4: never paid out instead)
export const DONE_WORDS: Record<string, string> = {
  stripe: 'It goes back to the card or account you paid with, and can take 5 to 10 working days to show.',
  mixed: 'The share you paid with wallet credit is back in your ReadTraining wallet, and the rest goes back to the card or account you paid with, which can take 5 to 10 working days to show.',
  none: 'It is back in your ReadTraining wallet, ready to use on your next booking.',
  bank: 'We have sent it to you by bank transfer.',
  another: 'Our team has paid it back to you directly.',
  dispute: 'Your bank has already returned it to you, as it decided the dispute you raised with it in your favour.',
  closed_none: 'It was due back as ReadTraining wallet credit, which closed with your account, as closing it said.',
  closed_mixed: 'The share you paid with wallet credit closed with your account, as closing it said, and the rest goes back to the card or account you paid with, which can take 5 to 10 working days to show.',
}

export type DoneKey = keyof typeof DONE_WORDS

/** Which words a refunded refund takes, from how its money went back (saved at approval: back_via, back_outside_pence). */
export function doneKeyOf(r: { backVia: string | null; outsidePence: number | null; amountPence: number; failureReason: string | null; byDispute?: boolean; walletLost?: boolean }): DoneKey {
  if (r.byDispute) return 'dispute'
  if (r.failureReason) return 'another'
  if (r.backVia === 'bank') return 'bank'
  if (r.backVia === 'none') return r.walletLost ? 'closed_none' : 'none'
  if (r.backVia === 'stripe' && r.outsidePence !== null && r.outsidePence < r.amountPence) return r.walletLost ? 'closed_mixed' : 'mixed'
  return 'stripe'
}
/** SQL: the refund `r` was settled by a lost dispute (P3F-1), and its order's wallet share was lost with a closed account (J3). */
export const DONE_FACTS = (r: string) => `exists (select 1 from public.activity_log s where s.action = 'refund.settled_by_dispute' and s.metadata->>'refund' = ${r}.id::text) by_dispute,
  exists (select 1 from public.activity_log s where s.action = 'refund.wallet_lost' and s.metadata->>'refund' = ${r}.id::text) wallet_lost`
