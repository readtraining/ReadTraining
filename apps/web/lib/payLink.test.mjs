// The pay page's own rules (lib/payLink.js), with no browser. `pnpm test` runs it.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { blankLearners, learnerProblems, missingLines, payAddress } from "./payLink.js";

const CODE = "a".repeat(64);
describe("payAddress: the reference and pay code from the address", () => {
  it("a whole link", () => assert.deepEqual(payAddress("BK-2026-123456", `?k=${CODE}`), { ref: "BK-2026-123456", code: CODE }));
  it("a cut-off code, a capital code or none: no code", () => {
    assert.equal(payAddress("BK-2026-123456", `?k=${CODE.slice(1)}`).code, null);
    assert.equal(payAddress("BK-2026-123456", `?k=${CODE.toUpperCase()}`).code, null);
    assert.equal(payAddress("BK-2026-123456", "").code, null);
  });
  it("not a booking reference: none", () => {
    assert.equal(payAddress("RT-2026-123456", `?k=${CODE}`).ref, null);
    assert.equal(payAddress("BK-2026-12345", `?k=${CODE}`).ref, null);
  });
});

describe("missingLines and blankLearners: the places the customer fills in", () => {
  const view = { lines: [{ title: "A", quantity: 2, needsLearners: true }, { title: "B", quantity: 1, needsLearners: false }, { title: "C", quantity: 1, needsLearners: true }] };
  it("only lines with none, with the server's line numbers", () => assert.deepEqual(missingLines(view), [{ line: 0, quantity: 2, title: "A" }, { line: 2, quantity: 1, title: "C" }]));
  it("one blank per place", () => assert.deepEqual(blankLearners(view).map((x) => x.key), ["0-0", "0-1", "2-0"]));
  it("no booking yet: nothing", () => assert.deepEqual(missingLines(undefined), []));
});

describe("learnerProblems: what the form says before sending", () => {
  const ok = { key: "0-0", line: 0, firstName: "Sam", lastName: "Taylor", email: "sam@example.com", phone: "" };
  it("filled in: nothing", () => assert.deepEqual(learnerProblems([ok]), {}));
  it("each missing field", () => assert.deepEqual(Object.keys(learnerProblems([{ ...ok, firstName: " ", lastName: "", email: "sam" }])["0-0"]), ["firstName", "lastName", "email"]));
  it("a short phone, but an empty one is fine", () => {
    assert.ok(learnerProblems([{ ...ok, phone: "0770" }])["0-0"].phone);
    assert.deepEqual(learnerProblems([{ ...ok, phone: "" }]), {});
  });
  it("the same email twice on a line, in any case", () => assert.ok(learnerProblems([ok, { ...ok, key: "0-1", email: "SAM@example.com" }])["0-1"].email));
  it("the same email on two lines: fine", () => assert.deepEqual(learnerProblems([ok, { ...ok, key: "1-0", line: 1 }]), {}));
});
