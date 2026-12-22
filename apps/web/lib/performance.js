// Performance (M5-35, components/providerWorkspace/ProviderPerformance.jsx): the days it shows and how a total compares with the period
// before. Days are UK days as YYYY-MM-DD; the figures and the period before are the API's (provider.performance).

export const MAX_DAYS = 366;
const DAY = 86400000;
const ms = (day) => Date.parse(`${day}T00:00:00Z`);
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
export const ukToday = (now = new Date()) => now.toLocaleDateString("en-CA", { timeZone: "Europe/London" });
export const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "") && !Number.isNaN(ms(v)) && dayOf(ms(v)) === v;

/** The quick choices, each as its first and last day. This month and the last 7 days run to today. */
export function quickRanges(today) {
  const first = `${today.slice(0, 8)}01`;
  const lastMonthEnd = dayOf(ms(first) - DAY);
  return {
    month: { from: first, to: today },
    lastMonth: { from: `${lastMonthEnd.slice(0, 8)}01`, to: lastMonthEnd },
    week: { from: dayOf(ms(today) - 6 * DAY), to: today },
  };
}
/** Which quick choice these days are, or "" for days chosen by hand. (On the 1st to the 7th two can be the same: the first wins.) */
export const quickOf = ({ from, to }, today) => Object.entries(quickRanges(today)).find(([, r]) => r.from === from && r.to === to)?.[0] ?? "";

/** What the address asks for: two real days in order, not after today and up to a year; anything else is this month. */
export function rangeFromAddress(from, to, today) {
  const r = { from, to };
  return isDay(from) && isDay(to) && from <= today && to <= today && !rangeProblem(r) ? r : quickRanges(today).month;
}
export function rangeProblem({ from, to }) {
  if (from > to) return "order";
  return Math.round((ms(to) - ms(from)) / DAY) + 1 > MAX_DAYS ? "long" : "";
}

const part = (day, opts) => new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: "UTC" }).format(new Date(ms(day)));
/** "10–30 Nov", "28 Nov – 4 Dec", "5 Dec"; with the year when it isn't this one, or the two days are in different years. */
export function rangeWords({ from, to }, today) {
  const year = from.slice(0, 4) !== to.slice(0, 4) || to.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {};
  const last = part(to, { day: "numeric", month: "short", ...year });
  if (from === to) return last;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${part(from, { day: "numeric" })}–${last}`;
  return `${part(from, { day: "numeric", month: "short", ...(from.slice(0, 4) !== to.slice(0, 4) ? year : {}) })} – ${last}`;
}

/**
 * How a total compares with the period before. A percentage only when it means something: from nothing it is "new", and with a total
 * below zero on either side (an earning after refunds: the card fee isn't given back) there is none to give.
 */
export function changeOf(now, before, { earning = false } = {}) {
  if (now < 0 || before < 0) return { kind: "none" };
  // the earning (plan §12): a period before that earned nothing gives no comparison, never "New"
  if (earning && before <= 0) return { kind: "none" };
  if (now === before) return { kind: "same" };
  if (before === 0) return { kind: "new" };
  const percent = ((now - before) / before) * 100;
  return { kind: percent > 0 ? "up" : "down", percent: Math.abs(percent) };
}
