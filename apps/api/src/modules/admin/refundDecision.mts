// What our team may do with a refund (M5-15; plan D2, D3, RQ4, C1). The ONE copy of the rule: our team's decide checks it under the
// locks, and Admin › Refunds and the order page show its answer (the buttons, or why there are none), so a page never offers what the
// server would refuse. Pure: tested in refundDecision.test.mts.
//
// - our team's own refund (or the system's), still asked for: approve its amount, or decline;
// - a learner's request the provider accepted: approve the provider's amount, never changed (RQ4), or decline;
// - a learner's request still with the provider: wait, while its 3 working days run (D2); once they have passed, or the provider is
//   suspended, or the date was cancelled (C1), decide it instead of the provider: all or part, with a written reason, or decline;
// - anything else (answered, withdrawn, approved, refunded, a cancellation): nothing, it is final.
import { addWorkingDays } from '../../lib/workingDays.mjs'

/** The provider's time to answer a learner's request: 3 working days after the day it was asked (D2). */
export const ANSWER_DAYS = 3

/** The day the provider must answer by (yyyy-mm-dd), from the London day it was asked. */
export const answerByOf = (askedDay: string, holidays: Set<string>) => addWorkingDays(askedDay, ANSWER_DAYS, holidays)

/** Our team's time to send a refund approved to go back by bank transfer (a staff booking's refund or cancellation, or the system's
 *  refund on a cancelled date): 5 working days after the day it was approved (the user, 24 Dec; UK refunds are expected within 14 days). */
export const SEND_DAYS = 5

/** The day a bank refund must be sent by (yyyy-mm-dd), from the London day it was approved. */
export const sendByOf = (approvedDay: string, holidays: Set<string>) => addWorkingDays(approvedDay, SEND_DAYS, holidays)

/** The latest London day whose due day (`dueOf`) is already before `today`: the lists read "overdue" as `day <= this`, the same answer
 *  as `dueOf` for every day (a due day moves forward with the day it counts from). */
function lastOverdueDay(today: string, holidays: Set<string>, dueOf: (day: string, holidays: Set<string>) => string): string {
  let d = new Date(`${today}T00:00:00Z`)
  for (let i = 0; i < 60; i++) {
    const day = d.toISOString().slice(0, 10)
    if (dueOf(day, holidays) < today) return day
    d = new Date(d.getTime() - 86400000)
  }
  return d.toISOString().slice(0, 10)
}

/** The latest London day a request can have been asked on and already be overdue `today` (its answer-by day before today). */
export const overdueAskedBy = (today: string, holidays: Set<string>) => lastOverdueDay(today, holidays, answerByOf)

/** The latest London day a bank refund can have been approved on and already be overdue `today` (its send-by day before today). */
export const overdueApprovedBy = (today: string, holidays: Set<string>) => lastOverdueDay(today, holidays, sendByOf)

export type RefundForDecision = {
  status: string
  askedBy: string
  kind: string
  /** the London day it was asked (yyyy-mm-dd) */
  askedDay: string
}
export type DecisionFacts = { providerSuspended: boolean; dateCancelled: boolean }

/** ours: approve its amount or decline; accepted: approve the provider's amount or decline; instead: decide instead of the provider
 *  (all or part, with a reason); wait: the provider is still within its time; final: nothing to decide */
export type OurMay = 'ours' | 'accepted' | 'instead' | 'wait' | 'final'
export type OurDecision = {
  may: OurMay
  /** a learner's request still with its provider: the day it must answer by */
  answerBy: string | null
  /** why our team may decide instead of the provider */
  why: 'overdue' | 'suspended' | 'cancelled' | null
}

export function ourDecision(r: RefundForDecision, today: string, holidays: Set<string>, f: DecisionFacts): OurDecision {
  if (r.kind === 'cancel') return { may: 'final', answerBy: null, why: null }
  if (r.askedBy !== 'learner') return { may: r.status === 'requested' ? 'ours' : 'final', answerBy: null, why: null }
  if (r.status === 'accepted') return { may: 'accepted', answerBy: null, why: null }
  if (r.status !== 'requested') return { may: 'final', answerBy: null, why: null }
  const answerBy = answerByOf(r.askedDay, holidays)
  const why = f.providerSuspended ? 'suspended' : f.dateCancelled ? 'cancelled' : answerBy < today ? 'overdue' : null
  return why ? { may: 'instead', answerBy, why } : { may: 'wait', answerBy, why: null }
}

/** The tab a refund sits in on Admin › Refunds, from the same answer (and, once approved, how its money goes back). */
export type RefundTab = 'decide' | 'provider' | 'refunding' | 'failed' | 'done'
export function tabOf(r: { status: string; backVia: string | null }, d: OurDecision): RefundTab {
  if (d.may === 'ours' || d.may === 'accepted' || d.may === 'instead') return 'decide'
  if (d.may === 'wait') return 'provider'
  // approved and waiting for its money (Stripe, or a bank transfer our team sends); approved before refunds were automatic (no
  // back_via) was settled by hand: done (R1)
  if (r.status === 'approved' && r.backVia) return 'refunding'
  if (r.status === 'failed') return 'failed'
  return 'done'
}
