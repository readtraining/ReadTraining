// The team training enquiry's checks and links (lib/enquiries.js). `pnpm test` runs it.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { EMPTY, enquiryFrom, enquiryProblems, quoteLink } from "./enquiries.js";

const good = { ...EMPTY, kind: "onsite", name: "Jane Smith", email: "jane@example.com", people: "8" };

describe("enquiryProblems", () => {
  it("nothing to fix", () => assert.deepEqual(enquiryProblems(good), {}));
  it("empty: the four it needs", () => assert.deepEqual(Object.keys(enquiryProblems(EMPTY)), ["kind", "name", "email", "people"]));
  it("people: whole, 1 to 1,000", () => {
    for (const people of ["1", "1000", 12]) assert.equal(enquiryProblems({ ...good, people }).people, undefined);
    for (const people of ["0", "-3", "2.5", "1001", "ten", "1e3"]) assert.ok(enquiryProblems({ ...good, people }).people, people);
  });
  it("email, phone, and no web address as a name or company", () => {
    for (const email of ["jane", "a@b", "a@b.com, c@d.com"]) assert.ok(enquiryProblems({ ...good, email }).email, email);
    for (const phone of ["12345", "ring 07700 900982"]) assert.ok(enquiryProblems({ ...good, phone }).phone, phone);
    assert.equal(enquiryProblems({ ...good, phone: "+44 (0)161 496-0000" }).phone, undefined);
    assert.ok(enquiryProblems({ ...good, name: "www.bad.example" }).name);
    assert.ok(enquiryProblems({ ...good, company: "https://bad.example" }).company);
  });
});

describe("links to /quote", () => {
  it("leaves out what is empty", () => {
    assert.equal(quoteLink(), "/quote");
    assert.equal(quoteLink({ course: "first-aid", kind: "group", people: 12, where: "" }), "/quote?course=first-aid&kind=group&people=12");
  });
  it("fills in only what the form takes", () => {
    assert.deepEqual(enquiryFrom({ kind: "group", people: "12", where: " Leeds " }), { kind: "group", people: "12", location: "Leeds" });
    assert.deepEqual(enquiryFrom({ kind: "x", people: "50+", where: ["a", "b"] }), { kind: "", people: "", location: "" });
    assert.deepEqual(enquiryFrom({ people: "0" }).people, "");
    assert.equal(enquiryFrom({ where: "a".repeat(500) }).location.length, 120);
  });
});
