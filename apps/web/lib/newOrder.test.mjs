// The New order form's own rules (lib/newOrder.js), with no browser. `pnpm test` runs it.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { blankLine, blankPerson, fillPeople, lineInput, orderInput, orderProblems, parseLearners, sizedPeople, unnamed } from "./newOrder.js";

const D = "7d0e3f5a-1111-4c3b-9a55-1c2d3e4f5a6b";
const person = (n, over = {}) => ({ ...blankPerson(), first: "Ana", last: `L${n}`, email: `p${n}@example.com`, ...over });
const customer = { first: "Sam", last: "Taylor", email: "Sam@Example.com ", phone: "07700 900 982", company: "", street: "", city: "", postcode: "" };
const line = (over = {}) => ({ ...blankLine(), courseId: "12", when: D, places: "2", people: [person(1), person(2)], ...over });

describe("sizedPeople: one learner block per place", () => {
  it("grows with new empty ones, shrinks from the end", () => {
    const a = [person(1)];
    assert.equal(sizedPeople(a, 3).length, 3);
    assert.equal(sizedPeople(a, 3)[0], a[0]);
    assert.equal(sizedPeople([person(1), person(2), person(3)], 1)[0].last, "L1");
  });
  it("never fewer than one, never more than 500", () => {
    assert.equal(sizedPeople([], 0).length, 1);
    assert.equal(sizedPeople([], 900).length, 500);
  });
});

describe("lineInput: a date or a self-paced course, the package and the places; never a price", () => {
  it("a date", () => assert.deepEqual(lineInput(line({ package: "Gold" })), { cohortId: D, package: "Gold", quantity: 2 }));
  it("self-paced", () => assert.deepEqual(lineInput(line({ when: "self-paced" })), { courseId: 12, quantity: 2 }));
  it("first aid needed by some", () => assert.equal(lineInput(line(), 1).firstAidNeed, 1));
  it("nothing chosen yet: none", () => {
    assert.equal(lineInput(line({ when: "" })), null);
    assert.equal(lineInput(line({ places: "x" })), null);
  });
});

describe("orderProblems: what the form says before sending", () => {
  const order = (over = {}) => ({ customer, lines: [line()], method: "payment_link", ...over });
  it("filled in: nothing", () => assert.deepEqual(orderProblems(order()), {}));
  it("the customer’s name, email and phone are needed (a phone booking)", () => {
    const e = orderProblems(order({ customer: { ...customer, first: "", email: "x", phone: "0770" } }));
    assert.deepEqual(Object.keys(e).sort(), ["c-email", "c-first", "c-phone"]);
  });
  it("a course, its dates and a package when it has them", () => {
    assert.ok(orderProblems(order({ lines: [line({ courseId: "" })] }))["l0-course"]);
    assert.ok(orderProblems(order({ lines: [line({ when: "" })] }))["l0-when"]);
    assert.ok(orderProblems(order(), { packagesOf: () => [{ name: "Gold" }] })["l0-package"]);
  });
  it("more places than are left", () => assert.match(orderProblems(order(), { left: () => 1 })["l0-places"], /Only 1 place is left/));
  it("the same person twice on one date, even across lines", () => {
    const e = orderProblems(order({ lines: [line({ places: "1", people: [person(1)] }), line({ places: "1", people: [person(1, { first: "Ben" })] })] }));
    assert.match(e["l1-p0-email"], /already on these dates/);
  });
  it("a payment link may leave the learners for the customer, unless the line asks the first aid question", () => {
    assert.deepEqual(orderProblems(order({ lines: [line({ later: true, people: [blankPerson(), blankPerson()] })] })), {});
    assert.ok(orderProblems(order({ lines: [line({ later: true, people: [blankPerson(), blankPerson()] })] }), { asks: () => true })["l0-p0-first"]);
  });
  it("free: every learner is needed (nobody fills them in later)", () => assert.ok(orderProblems(order({ method: "free", lines: [line({ later: true, people: [blankPerson(), blankPerson()] })] }))["l0-p0-first"]));
  it("the first aid answer where it is asked", () => assert.ok(orderProblems(order(), { asks: () => true })["l0-p0-firstAid"]));
});

describe("orderInput: what is sent", () => {
  const base = { customer, lines: [line({ people: [person(1, { firstAid: "need" }), person(2, { firstAid: "have" })] })], method: "payment_link", sendReceipt: true, sendJoining: false };
  it("the customer tidied, the ticks, the key and the total shown", () => {
    const x = orderInput(base, { key: "K", seenTotalPence: 30000, organisationId: "O" });
    assert.equal(x.buyer.email, "sam@example.com");
    assert.deepEqual([x.key, x.seenTotalPence, x.organisationId, x.sendReceipt, x.sendJoining], ["K", 30000, "O", true, false]);
  });
  it("first aid answers and the count needing it only where asked", () => {
    const x = orderInput(base, { asks: () => true });
    assert.equal(x.lines[0].firstAidNeed, 1);
    assert.deepEqual(x.learners.map((l) => l.firstAid), ["need", "have"]);
    assert.equal(orderInput(base, {}).learners[0].firstAid, undefined);
  });
  it("free: never first aid", () => {
    const x = orderInput({ ...base, method: "free" }, { asks: () => true });
    assert.equal(x.lines[0].firstAidNeed, undefined);
    assert.equal(x.learners[0].firstAid, undefined);
  });
  it("learners left for the customer: none sent for that line", () => assert.deepEqual(orderInput({ ...base, lines: [line({ later: true })] }, {}).learners, []));
});

describe("parseLearners: a pasted list", () => {
  const pick = (p) => [p.first, p.last, p.email, p.phone];
  it("commas, a spreadsheet's tabs, semicolons and an email in brackets", () => {
    const { people, bad } = parseLearners("Abdul Wahab, Abdul@Example.com, 07700 900 982\nNain\tKhan\tnain@example.com\nAna Lopez; ana@example.com\nSam Taylor <sam@example.com>");
    assert.deepEqual(people.map(pick), [
      ["Abdul", "Wahab", "abdul@example.com", "07700 900 982"],
      ["Nain", "Khan", "nain@example.com", ""],
      ["Ana", "Lopez", "ana@example.com", ""],
      ["Sam", "Taylor", "sam@example.com", ""],
    ]);
    assert.deepEqual(bad, []);
  });
  it("a last name of several words, and the email first", () => assert.deepEqual(pick(parseLearners("ana@example.com, Ana de la Cruz").people[0]), ["Ana", "de la Cruz", "ana@example.com", ""]));
  it("a heading line and empty lines are skipped", () => {
    const r = parseLearners("Name, Email\n\n  \nAna Lopez, ana@example.com");
    assert.equal(r.people.length, 1);
    assert.deepEqual(r.bad, []);
  });
  it("no email: kept as typed", () => assert.deepEqual(parseLearners("Ana Lopez\nBen Ode, ben@example.com").bad, ["Ana Lopez"]));
  it("one name, or none: the rest left for the row to ask", () => {
    const { people, bad } = parseLearners("husnain husnain@gmail.com\n husnain@gmail.com");
    assert.deepEqual(people.map(pick), [["husnain", "", "husnain@gmail.com", ""], ["", "", "husnain@gmail.com", ""]]);
    assert.deepEqual(bad, []);
    assert.equal(unnamed(people), 2);
  });
  it("an apostrophe in the email and the name: the whole address, and O'Brien the last name", () =>
    assert.deepEqual(pick(parseLearners("Mary O'Brien, mary.o'brien@example.com").people[0]), ["Mary", "O'Brien", "mary.o'brien@example.com", ""]));
  it("an email in quotes: the quotes aren't part of it", () =>
    assert.deepEqual(pick(parseLearners("Ana Lopez, 'ana@example.com'").people[0]), ["Ana", "Lopez", "ana@example.com", ""]));
  it("two emails on a line: left in the box, never one of them taken as the name", () => {
    const r = parseLearners("Ana Lopez, ana@example.com, boss@example.com\nBen Ode, ben@example.com");
    assert.deepEqual(r.twice, ["Ana Lopez, ana@example.com, boss@example.com"]);
    assert.deepEqual(r.people.map(pick), [["Ben", "Ode", "ben@example.com", ""]]);
    assert.deepEqual(r.bad, []);
  });
  it("a short number is neither a phone nor a name", () => assert.deepEqual(pick(parseLearners("Ana Lopez, ana@example.com, 123").people[0]), ["Ana", "Lopez", "ana@example.com", ""]));
  it("each learner its own key", () => {
    const { people } = parseLearners("A B, a@example.com\nC D, c@example.com");
    assert.notEqual(people[0].key, people[1].key);
  });
});

describe("fillPeople: pasted learners into a line's rows", () => {
  const empty = () => blankPerson();
  it("empty rows first, then after the last", () => {
    const typed = person(1);
    const { people, left } = fillPeople([typed, empty(), empty()], [person(7), person(8), person(9)]);
    assert.deepEqual(people.map((p) => p.last), ["L1", "L7", "L8", "L9"]);
    assert.deepEqual(left, []);
  });
  it("a typed row is never written over", () => assert.equal(fillPeople([person(1)], [person(2)]).people[0].last, "L1"));
  it("up to 500 rows: the rest left", () => {
    const { people, left } = fillPeople([person(1)], [person(2), person(3), person(4)], 3);
    assert.equal(people.length, 3);
    assert.deepEqual(left.map((p) => p.last), ["L4"]);
  });
});
