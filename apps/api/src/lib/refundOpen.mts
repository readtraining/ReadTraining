import { sql } from '@readtraining/db'

// One rule for "a refund is still open" (architecture review A9, M5-11): asked for and not yet decided by our team, or accepted by the
// provider and waiting for our team (M5-13, M5-15). An open refund keeps its booking out of payouts, counts against what can still be
// asked for, and stops a second request. Every query and page reads it from here; never a copy of the list.
export const OPEN_REFUND = ['requested', 'accepted'] as const
export const isOpenRefund = (status: string) => (OPEN_REFUND as readonly string[]).includes(status)
/** SQL: the refund row (its table alias, or none) is open */
export const refundIsOpen = (alias = '') => sql.raw(`${alias ? `${alias}.` : ''}status in ('requested', 'accepted')`)
