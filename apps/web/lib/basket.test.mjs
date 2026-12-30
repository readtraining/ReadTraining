// The basket's own rules (lib/basket.js, lib/quoteLines.js), with no browser: a guest basket merged into an account's, the places a
// line can hold, what is sent for a price (never a price), what stops payment, and a date the provider changed after it was added.
// `pnpm test` runs it (tsx, which reads the @/ paths from tsconfig.json).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { asksFirstAid, basketIssues, firstAidAnswers, keepAnswers, lineKey, maxDelegates, mergeAccount, MAX_DELEGATES, whenWhere, whenWhereShort } from "@/lib/basket";
import { dateUpdate, quoteLineOf, serverDateOf, serverIssues } from "@/lib/quoteLines";

const DATE = "9c157af2-bb83-4f67-859d-0cfa7e4e0a4c";
const line = (over = {}) => ({ id: 1716, title: "Fire Marshal", sessionId: DATE, mode: "classroom", date: "2027-01-16", endDate: "2027-01-17", time: "09:30 to 16:30", venue: "Leeds Centre, 1 Park Row", city: "Leeds", postcode: "LS1 5HN", quantity: 1, selected: true, ...over });
// a quote line as the server sends it for that date
const quoted = (over = {}) => ({ cohortId: DATE, method: "classroom", startsOn: "2027-01-16", endsOn: "2027-01-17", sessions: [{ date: "2027-01-16", end: "2027-01-17", from: "09:30", to: "16:30" }], venue: { name: "Leeds Centre", street: "1 Park Row", city: "Leeds", postcode: "LS1 5HN" }, problem: null, ...over });

describe("mergeAccount: a guest basket joins the account's at sign-in", () => {
  it("the same date in both is kept once, with the larger number of places", () => {
    const out = mergeAccount([line({ quantity: 3 })], [line({ quantity: 2 })]);
    assert.equal(out.length, 1);
    assert.equal(out[0].quantity, 3);
  });
  it("lines only on the account, or only in this browser, are all kept", () => {
    const other = line({ sessionId: "0b9f1d6e-3c1a-4f0e-9a51-2b8c7d6e5f40" });
    const out = mergeAccount([line()], [other]);
    assert.deepEqual(out.map(lineKey).sort(), [lineKey(line()), lineKey(other)].sort());
  });
  it("never more places than the date has", () => {
    const out = mergeAccount([line({ quantity: 9, places: 4 })], [line({ quantity: 2, places: 4 })]);
    assert.equal(out[0].quantity, 4);
  });
});

describe("maxDelegates: the places one line can hold (plan B7)", () => {
  it("the date's places left", () => assert.equal(maxDelegates(line({ places: 30 })), 30));
  it("at most 500, the most one order holds", () => {
    assert.equal(MAX_DELEGATES, 500);
    assert.equal(maxDelegates(line({ places: 900 })), 500);
    assert.equal(maxDelegates(line()), 500);
  });
});

describe("quoteLineOf: what is sent for a price (never a price)", () => {
  it("a date: its id, the package's name and the places", () => {
    assert.deepEqual(quoteLineOf(line({ price: 99, bundle: { name: " Course only " } }), 2), { cohortId: DATE, package: "Course only", quantity: 2 });
  });
  it("a self-paced course: its course number", () => {
    assert.deepEqual(quoteLineOf({ id: 7, sessionId: "sp-7" }, 1), { courseId: 7, quantity: 1 });
  });
  it("a line with no date the server knows: nothing (it can't stop the others)", () => {
    assert.equal(quoteLineOf({ id: 7, sessionId: "old-demo-date" }, 1), null);
  });
});

describe("basketIssues: what stops payment", () => {
  it("a course with no date", () => {
    assert.deepEqual(basketIssues([{ id: 1, title: "CCTV" }]), ["Choose a date: CCTV"]);
  });
  it("a date the provider changed, until the learner keeps it or changes it", () => {
    assert.deepEqual(basketIssues([line({ changed: { was: "Mon, 1 Mar 2027" } })]), ["Check the new date: Fire Marshal"]);
    assert.deepEqual(basketIssues([line()]), []);
  });
});

describe("dateUpdate: a date as the provider has it now (QA M4-16 #4)", () => {
  it("the server's date in the basket's own words", () => {
    assert.deepEqual(serverDateOf(quoted()), { mode: "classroom", date: "2027-01-16", endDate: "2027-01-17", time: "09:30 to 16:30", venue: "Leeds Centre, 1 Park Row", city: "Leeds", postcode: "LS1 5HN" });
  });
  it("nothing to change when the line already matches", () => assert.equal(dateUpdate(line(), quoted()), null));
  it("a day, time or place the learner saw has changed: updated, and what they added it for kept", () => {
    const p = dateUpdate(line({ date: "2027-03-01", endDate: "2027-03-01", time: "10:00 to 16:00", city: "London" }), quoted());
    assert.equal(p.date, "2027-01-16");
    assert.equal(p.city, "Leeds");
    assert.match(p.changed.was, /1 Mar 2027.*10:00 to 16:00.*London/);
  });
  it("a detail the line never had (an older line without its time): filled in quietly", () => {
    const p = dateUpdate(line({ time: "", postcode: "" }), quoted());
    assert.equal(p.time, "09:30 to 16:30");
    assert.equal(p.changed, undefined);
  });
  it("a date the server can't sell (cancelled): no 'changed' notice on top of its own reason", () => {
    const p = dateUpdate(line({ date: "2027-03-01" }), quoted({ problem: "This date has been cancelled." }));
    assert.equal(p.changed, undefined);
  });
  it("an answer on its way (stale), another date's answer or a self-paced course: nothing changed", () => {
    assert.equal(dateUpdate(line({ date: "2027-03-01" }), quoted({ stale: true })), null);
    assert.equal(dateUpdate(line({ date: "2027-03-01" }), quoted({ cohortId: "0b9f1d6e-3c1a-4f0e-9a51-2b8c7d6e5f40" })), null);
    assert.equal(dateUpdate({ id: 7, sessionId: "sp-7" }, { cohortId: null, method: "self-paced" }), null);
  });
  it("the venue's street or postcode changed: the notice names the venue, so the two sides differ", () => {
    const p = dateUpdate(line({ venue: "Leeds Centre, 9 Old Lane", postcode: "LS2 7AA" }), quoted());
    assert.match(p.changed.was, /Leeds Centre, 9 Old Lane, Leeds, LS2 7AA$/);
    assert.match(whenWhere({ ...line(), ...p }), /Leeds Centre, 1 Park Row, Leeds, LS1 5HN$/);
  });
  it("a date changed and then changed back: its notice goes", () => {
    const was = whenWhere(line());
    assert.deepEqual(dateUpdate(line({ changed: { was } }), quoted()), { changed: undefined });
  });
  it("a notice saved before 10 December (the town only) whose date reads the same again: it goes", () => {
    const online = line({ mode: "online", venue: "", city: "", postcode: "" });
    const q = quoted({ method: "live-online", venue: null });
    assert.deepEqual(dateUpdate({ ...online, changed: { was: whenWhereShort(online) } }, q), { changed: undefined });
  });
  it("a notice that still says something stays", () => assert.equal(dateUpdate(line({ changed: { was: "Mon, 1 Mar 2027 · 10:00 to 16:00 · London" } }), quoted()), null));
  it("an earlier change keeps what it was first added for", () => {
    const p = dateUpdate(line({ date: "2027-04-01", changed: { was: "first" } }), quoted());
    assert.equal(p.changed, undefined); // the line keeps its own `changed` (first) as it is
  });
});

describe("serverIssues: why a ticked line can't be paid for, the course first (QA 32-1, 32-2)", () => {
  const words = { tooMany: "Book up to 50 courses at a time. Untick some to book this one: {title}", notPriced: "Choose the date again: {title}" };
  const priced = (problem) => ({ asks: () => true, lineOf: () => ({ problem }) });
  it("the last place held by someone paying: the course, then the server's words as they are", () => {
    const why = "No places left right now. Someone is paying for the last place; if they don’t finish, it frees up within 15 minutes.";
    assert.deepEqual(serverIssues([line()], priced(why), words), [`Fire Marshal: ${why}`]);
  });
  it("a line the server can sell: nothing", () => assert.deepEqual(serverIssues([line()], priced(null), words), []));
  it("a line the request left out (past the 50 one request prices): says so, naming the course", () => {
    assert.deepEqual(serverIssues([line()], { asks: () => false, lineOf: () => null }, words), ["Book up to 50 courses at a time. Untick some to book this one: Fire Marshal"]);
  });
});

describe("first aid answers follow the places (QA FA14-1)", () => {
  it("places going down drop the removed learners' answers, so a place added again starts unanswered", () => {
    const five = line({ quantity: 5, firstAidAnswers: ["need", "have", "need", "need", "have"] });
    const two = keepAnswers({ ...five, quantity: 2 });
    assert.deepEqual(two.firstAidAnswers, ["need", "have"]);
    assert.deepEqual(firstAidAnswers({ ...two, quantity: 3 }), ["need", "have", null]);
    assert.equal(quoteLineOf({ ...two, quantity: 3 }, 3).firstAidNeed, 1);
  });
  it("places going up keep every answer", () => {
    const two = line({ quantity: 2, firstAidAnswers: ["need", "have"] });
    assert.equal(keepAnswers({ ...two, quantity: 4 }).firstAidAnswers.length, 2);
  });
});

// QA BSK-2 (15 Dec 2026): on an SIA date sold in packages, the package comes first; it decides whether first aid is asked at all
describe("asksFirstAid: the first aid question waits for the package", () => {
  const sia = { sessionId: "d1", date: "2027-02-20", mode: "classroom", subject: "security", sub: "sia-licence-training", topic: "door-supervisor" };
  const packages = [{ key: "only", name: "Course only" }, { key: "fa", name: "Course + first aid" }];
  it("asked on an SIA classroom date with one price", () => assert.equal(asksFirstAid(sia), true));
  it("not asked while the line's package isn't chosen", () => assert.equal(asksFirstAid({ ...sia, packages, bundle: null }), false));
  it("asked once a package without first aid is chosen", () => assert.equal(asksFirstAid({ ...sia, packages, bundle: packages[0] }), true));
  it("never asked when the package includes first aid", () => assert.equal(asksFirstAid({ ...sia, packages, bundle: packages[1], firstAid: "bundle" }), false));
});
