import { basketIssues, lineName, whenWhere, whenWhereShort } from "@/lib/basket";
import { timetable } from "@/lib/catalogueData";

// What the server needs to price one basket line (API checkout.quote): its date, or its self-paced course, the package chosen and
// the places. Never a price: the server works every price out itself. Kept free of other imports so it can be checked on its own.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SELF_PACED = /^sp-([1-9]\d{0,8})$/; // a self-paced option's line: "sp-<provider course id>" (lib/catalogueData.js)

/**
 * The quote's line for a basket line, or null when it can't be asked for: no date chosen yet, or an old saved line whose date
 * isn't one the server knows the shape of. Such a line is left out of the request (so it can't stop the others being priced)
 * and asks for its date itself. `quantity` is the line's places, as the basket shows them (lib/basket.js lineParts).
 */
export function quoteLineOf(item, quantity) {
  const id = String(item?.sessionId ?? "");
  const sp = SELF_PACED.exec(id);
  const where = UUID.test(id) ? { cohortId: id.toLowerCase() } : sp ? { courseId: Number(sp[1]) } : null;
  if (!where) return null;
  const pkg = typeof item.bundle?.name === "string" ? item.bundle.name.trim().slice(0, 60) : "";
  // how many of its learners need first aid (their answers in the basket, decided 14 Dec 2026): the server adds its own price for each
  const need = Array.isArray(item.firstAidAnswers) ? item.firstAidAnswers.slice(0, quantity).filter((a) => a === "need").length : 0;
  return { ...where, ...(pkg ? { package: pkg } : {}), quantity, ...(need ? { firstAidNeed: need } : {}) };
}

/** A typed coupon code as the quote takes it: spaces around it dropped, none as null (the server checks the rest). */
export const couponInput = (typed) => {
  const code = String(typed ?? "").trim();
  return code ? code.slice(0, 40) : null;
};

/**
 * The order summary's figures from the server's quote (API checkout.quote), in pounds as the summary shows them; null before the
 * first answer. `saved` is everything the learner saves: the dates' and packages' own offers (their was-prices, already inside the
 * subtotal), the Skill Saver discount and the coupon's, shown once under the total ("You save £x"); `saver` the Skill Saver line;
 * `coupon` the code, what it takes off, and why it takes nothing (`problem`, and its `kind`: lib/useQuote.js); `vatPaid` the VAT inside what the learner pays (shown only
 * above 0); `signIn` a signed-out visitor's note, with what signing in alone gives (Level 1's discount).
 */
export function summaryOf(quote) {
  if (!quote) return null;
  const pounds = (pence) => pence / 100;
  const bought = quote.lines.filter((l) => !l.problem && l.totalPence !== null);
  const offers = bought.reduce((sum, l) => sum + (l.wasPence && l.wasPence > l.unitPence ? (l.wasPence - l.unitPence) * l.quantity : 0), 0);
  const saved = offers + (quote.saver?.discountPence ?? 0) + (quote.coupon?.discountPence ?? 0);
  return {
    delegates: bought.reduce((sum, l) => sum + l.quantity, 0),
    subtotal: pounds(quote.subtotalPence),
    // first aid bought for learners who need it (in the subtotal; discounts never come off it, decided 14 Dec 2026)
    firstAid: pounds(bought.reduce((sum, l) => sum + (l.extrasPence ?? 0), 0)),
    saved: pounds(saved),
    saver: quote.saver ? { level: quote.saver.level, percent: quote.saver.percent, amount: pounds(quote.saver.discountPence) } : null,
    coupon: quote.coupon ? { code: quote.coupon.code, amount: pounds(quote.coupon.discountPence), problem: quote.coupon.problem, kind: quote.coupon.kind } : null,
    total: pounds(quote.totalPence),
    vatPaid: pounds(quote.vatPaidPence),
    signIn: quote.saverSignIn,
    // Klarna's range in pounds when it is offered (M4-52): the basket's pay-later note and the checkout's payment form
    payLater: quote.payLater ? { min: pounds(quote.payLater.minPence), max: pounds(quote.payLater.maxPence) } : null,
    ready: quote.ready,
  };
}

/**
 * What a line that can't be bought offers to fix it, from the server's reason (API checkout.quote): "package" (choose one: the
 * one chosen is gone, or none is), "date" (choose another date: cancelled, full, started, not taking bookings…) or null (only
 * removing it helps, e.g. a date no longer sold in packages).
 */
export function fixFor(problem) {
  if (!problem) return null;
  // the course itself can't be booked (closed, paused, gone): another date won't help, so no button that would do nothing (QA review)
  if (/^This course (isn’t taking bookings|can’t be booked|is no longer available)/.test(problem)) return null;
  if (/no longer sold in packages/i.test(problem)) return null;
  if (/package/i.test(problem)) return "package";
  return "date";
}

/**
 * Why each ticked line can't be paid for yet, from the server's answer (one entry per line; the basket's own issues, a date or package
 * to choose, are basketIssues'): a line the request left out (`words.tooMany` / `words.notPriced`, from data/basket.js), or the
 * server's reason (full, someone paying for the last place, cancelled…) after the course's name. The basket and the checkout show
 * the same list (QA 32-1).
 */
export function serverIssues(chosen, priced, words) {
  return chosen.flatMap((item) => {
    if (basketIssues([item]).length) return [];
    // not in the request: a date the server doesn't know the shape of (an old saved line), or past the 50 lines one request prices
    if (!priced.asks(item)) return [(quoteLineOf(item, 1) ? words.tooMany : words.notPriced).replace("{title}", lineName(item, chosen))];
    const problem = priced.lineOf(item)?.problem;
    return problem ? [`${lineName(item, chosen)}: ${problem}`] : [];
  });
}

/** A line's price from the server's answer, in pounds: what one place costs, the line's total (with any first aid) and its
 *  was-price (0 without one), and its first aid when it asks: how many need it, the provider's price each (null: not sold) and in all. */
export function linePrice(quoted) {
  if (!quoted || quoted.problem || quoted.totalPence === null) return null;
  const extras = (quoted.extrasPence ?? 0) / 100;
  const was = quoted.wasPence && quoted.wasPence > quoted.unitPence ? (quoted.wasPence * quoted.quantity) / 100 + extras : 0;
  const firstAid = quoted.firstAid ? { need: quoted.firstAidNeed ?? 0, each: quoted.firstAidPence == null ? null : quoted.firstAidPence / 100, total: extras } : null;
  return { unit: quoted.unitPence / 100, total: quoted.totalPence / 100, was, quantity: quoted.quantity, firstAid };
}

// ---- the date as the server has it now (QA M4-16 #4) ----
// A provider may change the days, times or venue of a date nobody has booked. The quote sends each date's details as they are now;
// a saved line that differs is brought up to date everywhere it shows (the basket, the checkout, the remove question, the "Added"
// panel, the account's copy). When a detail the learner saw changed, the line also gets `changed` (what they added it for), and
// the basket asks them to keep the new date or change it before paying (lib/basket.js lineIssues). A detail an older line never
// kept (no time, say) is filled in quietly; a date the server can't sell (cancelled, full…) shows that reason instead.
const DATE_FACTS = ["mode", "date", "endDate", "time", "venue", "city", "postcode"];
// a quote line's date in the basket line's own words (as lib/basket.js lineFor builds them from the course page), or null
export function serverDateOf(q) {
  if (!q || !q.cohortId || !q.startsOn || !q.method || q.method === "self-paced") return null;
  const v = q.venue;
  return {
    mode: q.method === "classroom" ? "classroom" : "online",
    date: q.startsOn,
    endDate: q.endsOn,
    time: timetable(q.sessions || []).time,
    venue: v ? [v.name, v.street].filter(Boolean).join(", ") : "",
    city: v?.city || "",
    postcode: v?.postcode || "",
  };
}
// what to change on a saved line to match the server, or null when it already does
export function dateUpdate(item, q) {
  const now = serverDateOf(q);
  if (!now || q.stale || item.sessionId !== q.cohortId) return null;
  const differs = DATE_FACTS.filter((k) => (item[k] ?? "") !== now[k]);
  const after = { ...item, ...now };
  // a notice whose date reads again as what the learner added it for (changed, then changed back, or a detail the notice never
  // showed) has nothing to say: it goes, and nothing waits to be confirmed
  const settled = Boolean(item.changed) && [whenWhere(after), whenWhereShort(after)].includes(item.changed.was);
  if (!differs.length) return settled ? { changed: undefined } : null;
  if (settled) return { ...now, changed: undefined };
  // only a change the learner can read in the notice raises it
  const seen = differs.some((k) => (item[k] ?? "") !== "") && whenWhere(after) !== whenWhere(item);
  return { ...now, ...(seen && !q.problem && !item.changed ? { changed: { was: whenWhere(item) } } : {}) };
}
