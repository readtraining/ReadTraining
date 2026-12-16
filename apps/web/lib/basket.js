import { basket as copy } from "@/data/basket";
import { TOPICS, courseSearch } from "@/data/courseTopics";
import { matchesPick } from "@/lib/catalogueData";
import { formatDateRange } from "@/lib/format";
import { modeLabel } from "@/lib/courseModes";

// The basket's rules and sums, in one place: the basket page, the checkout and the header all read these. A line is a course
// on one date (`sessionId`); `quantity` is its delegates; `selected` false leaves it out of this booking. Every way in adds a date;
// an older saved line without one asks for it in the basket's date pop-up. Prices, codes and totals are the server's
// (lib/useQuote.js, API checkout.quote): the helpers here only describe a line as the browser holds it.

// the package chosen on a date sold in packages (`bundle`: a provider's price plan's, or the client's own on a course page,
// lib/courseGuide.js) is part of the line: the same date with another package is another line
export const lineKey = (item) => `${item.id}:${item.sessionId || ""}${item.bundle?.key ? `:${item.bundle.key}` : ""}`;
// the most delegates one line can have (plan B7): the date's places left, at most 500, the most places one order holds (API
// checkout quote MAX_PLACES, orders_amounts in the database)
export const MAX_DELEGATES = 500;
export const maxDelegates = (item) => Math.min(MAX_DELEGATES, Number(item.places) || MAX_DELEGATES);
// A ticked line is part of this booking; unticked lines stay in the basket for later and are left out of the total and payment.
export const isSelected = (item) => item.selected !== false;

// The basket line for a course on one session (from the course page, the catalogue card's date pop-up or a date changed in the
// basket). A date sold in packages keeps them on the line (`packages`, for "Change package") with the one chosen (`pkgKey`): the
// line's price is that package's. Without one chosen yet the line asks for it (lineIssues).
export const lineFor = (course, session, pkgKey = null) => ({
  id: course.id,
  title: course.title,
  imageSrc: course.imageSrc,
  slug: course.slug,
  subject: course.subject,
  sub: course.sub,
  topic: course.topic,
  ...priced(session, session.packages?.find((p) => p.key === pkgKey) ?? null),
  packages: session.packages ?? null,
  ...(session.packages?.find((p) => p.key === pkgKey)?.firstAid ? { firstAid: "bundle" } : {}),
  sessionId: session.id,
  mode: session.mode,
  date: session.date,
  endDate: session.endDate,
  time: session.time,
  venue: session.address,
  city: session.city,
  postcode: session.postcode,
  provider: session.provider,
  providerSlug: session.providerSlug ?? null,
  skillSaver: Boolean(session.skillSaver), // in Skill Saver: the learner's discount comes off this line
  places: session.places ?? null,
});

// One line per course and date: an undated line goes once the same course has a dated one, and the same course on the same date
// twice becomes one line with the delegates added up (a date changed in the basket onto a date already there).
export function mergeLines(list) {
  const out = [];
  for (const item of list) {
    if (!item.sessionId && list.some((o) => o.id === item.id && o.sessionId)) continue;
    const twin = out.find((o) => lineKey(o) === lineKey(item));
    if (twin) twin.quantity = Math.min(maxDelegates(twin), (Number(twin.quantity) || 1) + (Number(item.quantity) || 1));
    else out.push({ ...item });
  }
  return out;
}
// Signing in (M4-20): this browser's basket and the account's saved one become one. A line in both is kept once, with the larger
// delegate count (never added: the same basket seen twice, as after a session ran out, must not double) and this browser's copy of
// it (the fresher); the browser's lines come first, then the account's others. mergeLines then lets a dated line replace the course's
// undated one.
export function mergeAccount(local, saved) {
  const out = local.map((l) => ({ ...l }));
  for (const s of saved) {
    const i = out.findIndex((o) => lineKey(o) === lineKey(s));
    if (i === -1) out.push({ ...s });
    else out[i].quantity = Math.min(maxDelegates(out[i]), Math.max(Number(out[i].quantity) || 1, Number(s.quantity) || 1));
  }
  return mergeLines(out);
}
export { modeLabel };
export const hasDate = (item) => Boolean(item.sessionId && item.date);

const basePrice = (item) => Number(item.price ?? item.discountedPrice) || 0;
const wasBase = (item) => {
  const was = Number(item.wasPrice ?? item.originalPrice) || 0;
  return was > basePrice(item) ? was : 0;
};
// A classroom course whose SIA licence needs first aid (data/basket.js firstAid.picks, "category/sub-category/topic"). A line
// saved before lines kept their topic falls back to every security classroom course, as then.
export const firstAidFor = ({ mode, subject, sub, topic }) => {
  if (mode !== "classroom") return false;
  if (topic === undefined) return subject === "security";
  return copy.firstAid.picks.some((pick) => {
    const [c, s, t] = pick.split("/");
    return subject === c && (!s || sub === s) && (!t || topic === t);
  });
};
export const needsFirstAid = (item) => firstAidFor(item);
// The learner's first aid answer: "have" (a valid certificate), "need" (still to take one) or "bundle" (the package includes it).
// A line saved when first aid was a paid add-on ("add") reads as "need": nothing is charged for it now.
export const firstAidAnswer = (item) => (item.firstAid === "add" ? "need" : item.firstAid);
// Where to find Emergency First Aid at Work: its course page when one is live, the search when several are, null when none is
// (`courses`: the live catalogue's, useNav().courses).
export function firstAidCourseHref(courses = []) {
  const live = courses.filter((c) => matchesPick(c, TOPICS.efaw));
  return live.length === 1 ? live[0].href : live.length ? courseSearch("Emergency First Aid at Work") : null;
}

// The booking steps bar: "Choose your package" first when a course being booked comes in packages, otherwise "Choose a date".
export const bookingSteps = (withPackage) => (withPackage ? [copy.packageStep, ...copy.steps.slice(1)] : copy.steps);

// The price fields of a line: the chosen package's price (and its was-price, from its "Save £"), or the date's own.
function priced(session, pkg) {
  if (!pkg) return { price: session.price, wasPrice: session.wasPrice ?? session.price, bundle: null };
  return { price: pkg.price, wasPrice: pkg.wasPrice ?? pkg.price, bundle: { key: pkg.key, name: pkg.name } };
}
// A line sold in packages: the change that chooses package `key` (its price and name). Null when the line has no such package.
export const choosePackage = (item, key) => {
  const pkg = item.packages?.find((p) => p.key === key);
  if (!pkg) return null;
  const firstAid = pkg.firstAid ? "bundle" : item.firstAid === "bundle" ? undefined : item.firstAid;
  return { price: pkg.price, wasPrice: pkg.wasPrice ?? pkg.price, bundle: { key: pkg.key, name: pkg.name }, firstAid };
};
// the package a line was booked with ({ key, name }; the line's price is its price), or null
export const bundleOf = (item) => (item.bundle?.key ? item.bundle : null);
// first aid is part of the line's package: the basket doesn't ask about it, and it is never charged twice
export const firstAidInBundle = (item) => item.firstAid === "bundle";
// Each learner's first aid answer on the line (decided 14 Dec 2026), one per place in order: "need" (adds the provider's first aid
// price) or "have" (a valid certificate); null while unanswered. A line saved before, with one answer for the whole line, is asked
// again for each learner, as "need" now has a price.
export const firstAidAnswers = (item) => Array.from({ length: lineParts(item).quantity }, (_, i) => (Array.isArray(item.firstAidAnswers) ? item.firstAidAnswers[i] : null) || null);
export const firstAidDone = (item) => firstAidAnswers(item).every(Boolean);
// the line with its answers kept to its places: a place removed takes its answer with it, so a place added later starts unanswered
// (QA FA14-1: an old "need" came back and was charged unasked)
export const keepAnswers = (item) => (Array.isArray(item.firstAidAnswers) && item.firstAidAnswers.length > lineParts(item).quantity ? { ...item, firstAidAnswers: item.firstAidAnswers.slice(0, lineParts(item).quantity) } : item);
// the line's answers with learner `i`'s set (or every learner's, `i` null), kept to its places
export const withFirstAid = (item, i, answer) => firstAidAnswers(item).map((a, n) => (i === null || n === i ? answer : a));
// the basket asks the first aid question on this line (its SIA classroom course, a package without first aid)
// a line on a date sold in packages with none chosen yet (its date was changed in the basket to one on another plan)
export const needsPackage = (item) => Boolean(item.packages?.length) && !item.packages.some((p) => p.key === item.bundle?.key);
// the first aid question waits for the package (QA BSK-2, 15 Dec 2026): the package decides whether it is asked at all
export const asksFirstAid = (item) => hasDate(item) && needsFirstAid(item) && !needsPackage(item) && !firstAidInBundle(item);

// A line as the browser holds it: its places (within what the date allows) and the price it was added at. Only the places are
// sent for pricing; the price is shown only on an unticked line, which isn't being booked (every other figure is the server's).
export function lineParts(item) {
  const unit = basePrice(item);
  const unitWas = wasBase(item);
  const quantity = Math.min(maxDelegates(item), Math.max(1, Number(item.quantity) || 1)); // a date changed to one with fewer places
  return { unit, unitWas: unitWas > unit ? unitWas : 0, quantity, total: unit * quantity, was: unitWas > unit ? unitWas * quantity : 0 };
}

// What stops a line from going to payment (shown on the line, and listed under the Proceed button).
// a basket holds up to 100 lines (what the account keeps, API me.basket); a ticked line past the 50 one quote prices says so
// (data/basket.js quote.tooMany)
export const BASKET_LINES = 100;

// a dated line's day, times and place as one line ("Fri, 5 Feb 2027 · 09:00 to 17:00 · Leeds Centre, 1 Park Row, Leeds, LS1 5HN";
// "… · Live online"): the changed-date notice. It names every detail the notice is raised for (lib/quoteLines.js DATE_FACTS), so a
// change to the venue's street or postcode shows, never "changed" with the same words twice (QA, 10 Dec)
export const whenWhere = (item) =>
  [formatDateRange(item.date, item.endDate), item.time, [item.venue, item.city, item.postcode].filter(Boolean).join(", ") || modeLabel(item.mode)].filter(Boolean).join(" · ");
// the notice's words before 10 December (the town only), which a line saved then keeps as what it was added for
export const whenWhereShort = (item) =>
  [formatDateRange(item.date, item.endDate), item.time, item.city || item.venue || modeLabel(item.mode)].filter(Boolean).join(" · ");

export function lineIssues(item) {
  const issues = [];
  if (!hasDate(item)) issues.push("Choose a date");
  // the provider changed the date after it was added (QA M4-16 #4): the learner sees the new one and keeps it, or changes date
  else if (item.changed) issues.push(copy.changed.issue);
  else if (needsPackage(item)) issues.push("Choose a package");
  else if (asksFirstAid(item) && !firstAidDone(item)) issues.push(lineParts(item).quantity > 1 ? "Answer the first aid question for each learner" : "Answer the first aid question");
  return issues;
}

// Everything that stops the basket going to payment, one sentence each, naming the course.
// which booking a line is: its date, where, the delegates and the package ("Sun, 10 Jan 2027 · London · 2 delegates · Course only"),
// as the line shows them (the remove question, the "Added to your basket" panel)
export const bookingOf = (item) => {
  const quantity = lineParts(item).quantity;
  const bundle = !needsPackage(item) && bundleOf(item);
  return [
    hasDate(item) && (item.mode === "ondemand" ? item.time : formatDateRange(item.date, item.endDate)),
    hasDate(item) && item.mode !== "ondemand" && (item.city || item.venue || modeLabel(item.mode)),
    `${quantity} ${quantity === 1 ? "delegate" : "delegates"}`,
    bundle?.name,
  ].filter(Boolean).join(" · ");
};

// a line's name in the list of things to finish: its title, with its date when the same course is in the list more than once, so two
// dates of one course never read the same ("No places left: Door Supervisor on Wed, 10 Feb 2027")
export const lineName = (item, items) =>
  hasDate(item) && items.filter((i) => i.title === item.title).length > 1 ? `${item.title} on ${formatDateRange(item.date, item.endDate)}` : item.title;
export const basketIssues = (items) => items.flatMap((item) => lineIssues(item).map((issue) => `${issue}: ${lineName(item, items)}`));
