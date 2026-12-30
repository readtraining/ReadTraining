// When providers are paid (plan M10, the client's answer; decided again 10 Dec 2026): once a month on the payout day (Admin ›
// Financial settings, the 28th), for the courses delivered in the month before. When that day falls on a weekend or an England and
// Wales bank holiday, the next working day. Bank holidays come from gov.uk's own list (https://www.gov.uk/bank-holidays.json), read
// on the server and kept for a day; when it can't be reached, weekends only (a payout is never blocked by it). The working-day
// rules are lib/workingDays.mts's, shared.
import { workingDay } from './workingDays.mjs'

const iso = (d: Date) => d.toISOString().slice(0, 10)
const utc = (day: string) => new Date(`${day}T00:00:00Z`)

/** The last day of the month before `today`'s: what a payout run pays up to ("2027-03-31" on any day of April) */
export function lastMonthEnd(today: string): string {
  const d = utc(today)
  return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0)))
}

/** The next payout day on or after `today`: a month's payout day (1–28) as a working day. Last month's can move into this one
 * (28 Feb 2026 is a Saturday, so it is paid on Monday 2 March), so it is checked first, then this month's, then next month's */
export function nextPayoutDay(today: string, payoutDay: number, holidays: Set<string>): string {
  const t = utc(today)
  const inMonth = (m: number) => workingDay(iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + m, payoutDay))), holidays)
  return [-1, 0, 1].map(inMonth).find((d) => d >= today)!
}

/** What this month's run pays up to: the end of the month before its payout day's month. Usually the end of last month; but while
 * last month's payout day has moved into this month and not passed (Monday 2 March 2026 for Saturday 28 Feb), it is that payout's:
 * the end of the month before last, so February's courses aren't paid a month early */
export function payoutPeriodEnd(today: string, payoutDay: number, holidays: Set<string>): string {
  const t = utc(today)
  const lastMonths = workingDay(iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, payoutDay))), holidays)
  return lastMonths >= today ? lastMonthEnd(lastMonthEnd(today)) : lastMonthEnd(today)
}

/** The payout day of the period ending `periodEnd` (a month's last day): Financial settings' day in the month after it, as a working
 *  day (M5-26). 31 Jan 2026 → Mon 2 Mar (28 Feb is a Saturday); 30 Nov 2026 → Tue 29 Dec (28 Dec is the Boxing Day substitute). */
export function payoutDayOf(periodEnd: string, payoutDay: number, holidays: Set<string>): string {
  const p = utc(periodEnd)
  return workingDay(iso(new Date(Date.UTC(p.getUTCFullYear(), p.getUTCMonth() + 1, payoutDay))), holidays)
}

/** The latest period whose payout day is today or has passed (M5-26: the daily job's run, which catches up a missed night): of the
 *  last two month ends, the later one whose payout day has come. On 2 Mar 2026: 31 Jan; on 3 Mar too (28 Feb's day is 30 Mar). */
export function latestDuePeriod(today: string, payoutDay: number, holidays: Set<string>): string {
  // walked back until a period's own payout day has come (L1, the review of M5-26: on 1 Mar 2026, January's day is Mon 2 Mar, so
  // December's is the latest due, never January's a day early)
  let p = lastMonthEnd(today)
  while (payoutDayOf(p, payoutDay, holidays) > today) p = lastMonthEnd(p)
  return p
}
