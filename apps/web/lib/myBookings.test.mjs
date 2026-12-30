// Add to calendar (lib/myBookings.js calendarFile): course times are UK times, so the file says so. `pnpm test` runs it.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { calendarFile } from "@/lib/myBookings";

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
