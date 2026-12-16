// A date's days in a few words (lib/catalogueData.js dayPattern, decided 14 Dec 2026): what its first and last day don't say,
// so a date card never lists every day again. `pnpm test` runs it.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { dayPattern, timetable } from "@/lib/catalogueData";

const run = (from, n) => Array.from({ length: n }, (_, i) => { const d = new Date(`${from}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); });
const day = (iso, extra = {}) => ({ date: iso, from: "09:30", to: "16:30", ...extra });

describe("dayPattern: a date's days in a few words", () => {
  it("weekdays across a weekend", () => {
    // Mon 28 Dec to Fri 1 Jan, then Mon 4 Jan
    assert.equal(dayPattern([...run("2026-12-28", 5), "2027-01-04"]), "weekdays only");
    // 10 weekdays over two weeks
    assert.equal(dayPattern([...run("2027-01-04", 5), ...run("2027-01-11", 5)]), "weekdays only");
  });
  it("weekdays with a day off named", () => {
    assert.equal(dayPattern([...run("2026-12-28", 4), ...run("2027-01-04", 5)]), "weekdays only, not Fri 1 Jan");
    assert.equal(dayPattern(["2027-01-04", "2027-01-06", "2027-01-08"]), "weekdays only, not Tue 5 or Thu 7 Jan");
  });
  it("every Saturday", () => {
    assert.equal(dayPattern(["2027-01-02", "2027-01-09", "2027-01-16", "2027-01-23"]), "every Saturday");
  });
  it("weekends only", () => {
    assert.equal(dayPattern(["2027-01-02", "2027-01-03", "2027-01-09", "2027-01-10"]), "weekends only");
  });
  it("a day or two off in a run that has weekends", () => {
    assert.equal(dayPattern(["2027-01-01", "2027-01-02", "2027-01-04"]), "not Sun 3 Jan");
  });
  it("no simple pattern: nothing (the card offers See all dates)", () => {
    assert.equal(dayPattern(["2027-01-02", "2027-01-05", "2027-01-12", "2027-01-20", "2027-01-30"]), "");
  });
});

describe("timetable", () => {
  it("days in a row: no list and no pattern", () => {
    const t = timetable(run("2027-01-23", 5).map((d) => day(d)));
    assert.deepEqual([t.time, t.schedule, t.pattern], ["09:30 to 16:30", "", ""]);
  });
  it("a break: the pattern, and the list kept for See all dates", () => {
    const t = timetable([...run("2026-12-28", 5), "2027-01-04"].map((d) => day(d)));
    assert.equal(t.pattern, "weekdays only");
    assert.equal(t.schedule, "Mon 28 Dec to Fri 1 Jan, Mon 4 Jan");
  });
  it("times that vary keep their day-by-day list", () => {
    const t = timetable([day("2027-01-04"), day("2027-01-05", { from: "10:00" })]);
    assert.equal(t.time, "Times vary by day");
  });
});
