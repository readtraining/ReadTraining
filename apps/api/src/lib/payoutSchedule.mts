// When providers are paid (plan M10, the client's answer; decided again 10 Dec 2026): once a month on the payout day (Admin ›
// Financial settings, the 28th), for the courses delivered in the month before. When that day falls on a weekend or an England and
// Wales bank holiday, the next working day. Bank holidays come from gov.uk's own list (https://www.gov.uk/bank-holidays.json), read
// on the server and kept for a day; when it can't be reached, weekends only (a payout is never blocked by it).

const LIST = 'https://www.gov.uk/bank-holidays.json'
const KEEP_MS = 24 * 60 * 60 * 1000
let kept: { at: number; days: Set<string> } | null = null

/** England and Wales bank holidays ("2027-04-02"), and whether the list could be read */
export async function bankHolidays(): Promise<{ days: Set<string>; known: boolean }> {
  if (kept && Date.now() - kept.at < KEEP_MS) return { days: kept.days, known: true }
  try {
    const r = await fetch(LIST, { signal: AbortSignal.timeout(4000), headers: { accept: 'application/json' } })
    if (!r.ok) throw new Error(`gov.uk ${r.status}`)
    const data = (await r.json()) as { 'england-and-wales'?: { events?: { date: string }[] } }
    const days = new Set((data['england-and-wales']?.events ?? []).map((e) => e.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))
    if (!days.size) throw new Error('gov.uk list empty')
    kept = { at: Date.now(), days }
    return { days, known: true }
  } catch (e) {
    console.error(`[payouts] bank holidays not read: ${(e as Error)?.message ?? 'error'}`)
    return { days: kept?.days ?? new Set(), known: Boolean(kept) }
  }
}

const iso = (d: Date) => d.toISOString().slice(0, 10)
const utc = (day: string) => new Date(`${day}T00:00:00Z`)

/** The last day of the month before `today`'s: what a payout run pays up to ("2027-03-31" on any day of April) */
export function lastMonthEnd(today: string): string {
  const d = utc(today)
  return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0)))
}

/** `day`, or the next working day when it is a Saturday, Sunday or bank holiday */
export function workingDay(day: string, holidays: Set<string>): string {
  let d = utc(day)
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6 || holidays.has(iso(d))) d = new Date(d.getTime() + 86400000)
  return iso(d)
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
