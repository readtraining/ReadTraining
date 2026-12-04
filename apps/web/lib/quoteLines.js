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
  return { ...where, ...(pkg ? { package: pkg } : {}), quantity };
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
    saved: pounds(saved),
    saver: quote.saver ? { level: quote.saver.level, percent: quote.saver.percent, amount: pounds(quote.saver.discountPence) } : null,
    coupon: quote.coupon ? { code: quote.coupon.code, amount: pounds(quote.coupon.discountPence), problem: quote.coupon.problem, kind: quote.coupon.kind } : null,
    total: pounds(quote.totalPence),
    vatPaid: pounds(quote.vatPaidPence),
    signIn: quote.saverSignIn,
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
  if (/no longer sold in packages/i.test(problem)) return null;
  if (/package/i.test(problem)) return "package";
  return "date";
}

/** A line's price from the server's answer, in pounds: what one place costs, the line's total and its was-price (0 without one). */
export function linePrice(quoted) {
  if (!quoted || quoted.problem || quoted.totalPence === null) return null;
  const was = quoted.wasPence && quoted.wasPence > quoted.unitPence ? (quoted.wasPence * quoted.quantity) / 100 : 0;
  return { unit: quoted.unitPence / 100, total: quoted.totalPence / 100, was, quantity: quoted.quantity };
}
