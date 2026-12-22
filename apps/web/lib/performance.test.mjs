// The Performance page's days and comparisons (lib/performance.js). `pnpm test` runs it.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { changeOf, quickOf, quickRanges, rangeFromAddress, rangeProblem, rangeWords, ukToday } from "./performance.js";

const T = "2026-12-21";
describe("the days", () => {
  it("the quick choices", () => {
    assert.deepEqual(quickRanges(T), { month: { from: "2026-12-01", to: T }, lastMonth: { from: "2026-11-01", to: "2026-11-30" }, week: { from: "2026-12-15", to: T } });
    assert.deepEqual(quickRanges("2028-03-01").lastMonth, { from: "2028-02-01", to: "2028-02-29" });
    assert.deepEqual(quickRanges("2027-01-02").lastMonth, { from: "2026-12-01", to: "2026-12-31" });
  });
  it("which one these days are", () => {
    assert.equal(quickOf({ from: "2026-12-01", to: T }, T), "month");
    assert.equal(quickOf({ from: "2026-11-01", to: "2026-11-30" }, T), "lastMonth");
    assert.equal(quickOf({ from: "2026-12-02", to: T }, T), "");
    assert.equal(quickOf({ from: "2026-12-01", to: "2026-12-07" }, "2026-12-07"), "month");
  });
  it("an odd address opens on this month", () => {
    const month = quickRanges(T).month;
    assert.deepEqual(rangeFromAddress("2026-10-01", "2026-10-31", T), { from: "2026-10-01", to: "2026-10-31" });
    for (const [a, b] of [[null, null], ["2026-02-30", T], ["2026-12-10", "2026-12-01"], ["2026-12-01", "2027-01-05"], ["2024-01-01", T], ["x", "y"], ["2026-12-01", ""]]) assert.deepEqual(rangeFromAddress(a, b, T), month, `${a} ${b}`);
  });
  it("up to a year, the right way round", () => {
    assert.equal(rangeProblem({ from: "2025-12-21", to: T }), "");
    assert.equal(rangeProblem({ from: "2025-12-20", to: T }), "long");
    assert.equal(rangeProblem({ from: T, to: "2026-12-20" }), "order");
  });
  it("in words", () => {
    assert.equal(rangeWords({ from: "2026-11-10", to: "2026-11-30" }, T), "10–30 Nov");
    assert.equal(rangeWords({ from: "2026-11-28", to: "2026-12-04" }, T), "28 Nov – 4 Dec");
    assert.equal(rangeWords({ from: T, to: T }, T), "21 Dec");
    assert.equal(rangeWords({ from: "2025-12-01", to: "2025-12-31" }, T), "1–31 Dec 2025");
    assert.equal(rangeWords({ from: "2025-12-30", to: "2026-01-04" }, T), "30 Dec 2025 – 4 Jan 2026");
  });
  it("today is the UK’s", () => assert.equal(ukToday(new Date("2026-06-30T23:30:00Z")), "2026-07-01"));
});

describe("changeOf", () => {
  it("a percentage only when it means something", () => {
    assert.deepEqual(changeOf(150, 100), { kind: "up", percent: 50 });
    assert.deepEqual(changeOf(25, 100), { kind: "down", percent: 75 });
    assert.deepEqual(changeOf(0, 100), { kind: "down", percent: 100 });
    assert.deepEqual(changeOf(5, 0), { kind: "new" });
    assert.deepEqual(changeOf(0, 0), { kind: "same" });
    for (const [a, b] of [[-290, 5000], [5000, -290], [-290, -290], [-1, 0], [0, -1]]) assert.deepEqual(changeOf(a, b), { kind: "none" });
    // the earning card: nothing earned before gives no comparison (plan §12), never "New" or "No change"
    assert.deepEqual(changeOf(5, 0, { earning: true }), { kind: "none" });
    assert.deepEqual(changeOf(0, 0, { earning: true }), { kind: "none" });
    assert.deepEqual(changeOf(150, 100, { earning: true }), { kind: "up", percent: 50 });
  });
});
