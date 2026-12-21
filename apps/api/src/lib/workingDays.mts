// Working days (England and Wales): weekends and bank holidays are not working days. ONE copy, shared: the payout day (lib/payoutSchedule
// .mts), the provider's 3 working days to answer a refund request (M5-13 `answerBy`) and the overdue flag (M5-18). Bank holidays come
// from gov.uk's own list (https://www.gov.uk/bank-holidays.json), read on the server and kept for a day; when it can't be reached,
// weekends only (nothing is ever blocked by it).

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
    console.error(`[working days] bank holidays not read: ${(e as Error)?.message ?? 'error'}`)
    return { days: kept?.days ?? new Set(), known: Boolean(kept) }
  }
}

const iso = (d: Date) => d.toISOString().slice(0, 10)
const utc = (day: string) => new Date(`${day}T00:00:00Z`)
const isWorking = (d: Date, holidays: Set<string>) => d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !holidays.has(iso(d))

/** `day`, or the next working day when it is a Saturday, Sunday or bank holiday */
export function workingDay(day: string, holidays: Set<string>): string {
  let d = utc(day)
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6 || holidays.has(iso(d))) d = new Date(d.getTime() + 86400000)
  return iso(d)
}

/** `n` working days after `day` (yyyy-mm-dd): `day` itself never counts, weekends and bank holidays are skipped. A request asked on a
 *  Friday with 3 working days to answer is due on the Wednesday (Monday, Tuesday, Wednesday). */
export function addWorkingDays(day: string, n: number, holidays: Set<string>): string {
  let d = utc(day)
  let left = n
  while (left > 0) {
    d = new Date(d.getTime() + 86400000)
    if (isWorking(d, holidays)) left--
  }
  return iso(d)
}

/** `n` working days before `day` (yyyy-mm-dd): `day` itself never counts, weekends and bank holidays are skipped. Our evidence date
 *  for a dispute is the bank's less 2 working days (M5-20): due Monday, ours is the Thursday before. */
export function subtractWorkingDays(day: string, n: number, holidays: Set<string>): string {
  let d = utc(day)
  let left = n
  while (left > 0) {
    d = new Date(d.getTime() - 86400000)
    if (isWorking(d, holidays)) left--
  }
  return iso(d)
}

/** The working day before `day` (yyyy-mm-dd): a provider's reminder goes then (M5-18, Q1). The day before a Monday is the Friday. */
export function previousWorkingDay(day: string, holidays: Set<string>): string {
  let d = new Date(utc(day).getTime() - 86400000)
  while (!isWorking(d, holidays)) d = new Date(d.getTime() - 86400000)
  return iso(d)
}

/** How many working days `today` is past `due` (0 when not past; at least 1 once past, so a Friday deadline read that weekend is 1
 *  over, never "0 working days"): due Wednesday is 1 over on Thursday, 2 on Friday and that weekend, 3 on Monday (M5-18). */
export function workingDaysOver(due: string, today: string, holidays: Set<string>): number {
  if (today <= due) return 0
  let n = 0
  let d = utc(due)
  const end = utc(today)
  while (d < end) {
    d = new Date(d.getTime() + 86400000)
    if (isWorking(d, holidays)) n++
  }
  return Math.max(1, n)
}
