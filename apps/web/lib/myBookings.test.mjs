// Add to calendar (lib/myBookings.js calendarFile): course times are UK times, so the file says so. `pnpm test` runs it.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { bookingQuery, calendarFile, purchasesPage } from "@/lib/myBookings";

const ics = (p) => decodeURIComponent(calendarFile(p).split(",")[1]);
const place = { ref: "RT-2026-123456", title: "First Aid, at Work", provider: "QA Training", mode: "live-online", joinUrl: "https://zoom.us/j/1", sessions: [{ date: "2026-12-14", end: "2026-12-15", from: "09:30", to: "16:30" }] };

describe("Add to calendar", () => {
  it("each day's times are UK times (Europe/London), not the calendar's own zone", () => {
    const f = ics(place);
    assert.match(f, /DTSTART;TZID=Europe\/London:20261214T093000\r\n/);
    assert.match(f, /DTEND;TZID=Europe\/London:20261214T163000\r\n/);
    assert.match(f, /DTSTART;TZID=Europe\/London:20261215T093000\r\n/);
    assert.doesNotMatch(f, /DTSTART:2026/); // every event time names the zone (only the zone's own rules have a plain DTSTART)
  });
  it("the file describes the UK zone once (GMT, and BST from the last Sunday of March to the last Sunday of October)", () => {
    const f = ics(place);
    assert.equal(f.match(/BEGIN:VTIMEZONE/g).length, 1);
    assert.match(f, /TZID:Europe\/London\r\nBEGIN:DAYLIGHT\r\nTZOFFSETFROM:\+0000\r\nTZOFFSETTO:\+0100/);
    assert.match(f, /RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU/);
    assert.match(f, /RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU/);
    assert.ok(f.indexOf("END:VTIMEZONE") < f.indexOf("BEGIN:VEVENT"));
  });
  it("one event a day, with the course, the joining link and the booking", () => {
    const f = ics(place);
    assert.equal(f.match(/BEGIN:VEVENT/g).length, 2);
    assert.ok(f.includes("SUMMARY:First Aid\\, at Work")); // a comma escaped, as the format asks
    assert.match(f, /LOCATION:https:\/\/zoom\.us\/j\/1/);
  });
  it("a place with no days has no file", () => assert.equal(calendarFile({ ...place, sessions: [] }), null));
});

describe("attendingShort: a place's learners on its My learning card (15 Dec)", async () => {
  const { attendingShort } = await import("@/lib/myBookings");
  const L = (name, me = false) => ({ name, me });
  it("one or two by name, the signed-in learner as You first", () => {
    assert.equal(attendingShort([L("Sam Patel")]), "Sam Patel");
    assert.equal(attendingShort([L("Ali Khan", true)]), "You");
    assert.equal(attendingShort([L("Sam Patel"), L("Ali Khan", true)]), "You and Sam Patel");
    assert.equal(attendingShort([L("Sam Patel"), L("Jo Lee")]), "Sam Patel and Jo Lee");
  });
  it("three or more as a count", () => {
    assert.equal(attendingShort([L("A"), L("B"), L("C"), L("D"), L("E"), L("F")]), "6 learners");
    assert.equal(attendingShort([L("A"), L("B", true), L("C"), L("D"), L("E"), L("F")]), "you and 5 others");
  });
});

// Purchase history's page, carried to a booking's page and receipt so their back links return to it (QA 30 Dec)
describe("Purchase history's page on a booking's pages", () => {
  it("a whole number from 2 up to the list's most is kept", () => {
    assert.equal(purchasesPage("2"), 2);
    assert.equal(purchasesPage("10000"), 10000);
  });
  it("page 1 and anything that isn't a whole page number is page 1 (nothing carried)", () => {
    for (const v of ["1", "0", "-1", "2.5", "1e3", "abc", "", " 2", "02", "10001", "999999", undefined, ["2", "3"]]) assert.equal(purchasesPage(v), null, String(v));
  });
  it("where it was opened from wins over the page; nothing when neither", () => {
    assert.equal(bookingQuery({ page: 3 }), "?page=3");
    assert.equal(bookingQuery({ from: "learning", page: 3 }), "?from=learning");
    assert.equal(bookingQuery({}), "");
    assert.equal(bookingQuery({ page: null }), "");
  });
});
