import { expect, test } from "bun:test";

const { parseIcs, unfoldLines } = await import("../../builtin-skills/ics_calendar/index.ts");

const NOW = new Date("2026-10-07T12:00:00Z");
const cal = (...events: string[]) => `BEGIN:VCALENDAR\r\n${events.map((e) => `BEGIN:VEVENT\r\n${e}\r\nEND:VEVENT`).join("\r\n")}\r\nEND:VCALENDAR`;
const starts = (ics: string, days: number) => parseIcs(ics, days, NOW).map((e) => e.start!.toISOString());

test("unfoldLines joins continuation lines", () => {
  expect(unfoldLines("SUMMARY:Hello\r\n  world\r\nX:1")).toEqual(["SUMMARY:Hello world", "X:1"]);
});

test("weekly rule with INTERVAL=2 and BYDAY anchors on DTSTART's own week", () => {
  const ics = cal("SUMMARY:Class\r\nDTSTART:20261007T150000Z\r\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE");
  expect(starts(ics, 20)).toEqual(["2026-10-07T15:00:00.000Z", "2026-10-19T15:00:00.000Z", "2026-10-21T15:00:00.000Z"]);
});

test("COUNT counts only real occurrences", () => {
  const ics = cal("SUMMARY:Class\r\nDTSTART:20261007T150000Z\r\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=2");
  expect(starts(ics, 60)).toEqual(["2026-10-07T15:00:00.000Z", "2026-10-19T15:00:00.000Z"]);
});

test("a daily event keeps its local wall-clock time across a DST change", () => {
  const ics = cal("SUMMARY:Standup\r\nDTSTART;TZID=America/Chicago:20261030T090000\r\nRRULE:FREQ=DAILY");
  const now = new Date("2026-10-30T12:00:00Z");
  expect(parseIcs(ics, 4, now).map((e) => e.start!.toISOString())).toEqual([
    "2026-10-30T14:00:00.000Z",
    "2026-10-31T14:00:00.000Z",
    "2026-11-01T15:00:00.000Z",
    "2026-11-02T15:00:00.000Z",
  ]);
});

const iso = (ics: string, days: number, now: string) => parseIcs(ics, days, new Date(now)).map((e) => e.start!.toISOString());

test("monthly occurrences keep the local time of day across DST", () => {
  const ics = cal("SUMMARY:Rent\r\nDTSTART;TZID=America/Chicago:20261001T090000\r\nRRULE:FREQ=MONTHLY;COUNT=2");
  expect(iso(ics, 90, "2026-10-01T00:00:00Z")).toEqual(["2026-10-01T14:00:00.000Z", "2026-11-01T15:00:00.000Z"]);
});

test("monthly BYDAY with an ordinal picks the nth weekday", () => {
  const ics = cal("SUMMARY:Review\r\nDTSTART:20260915T100000Z\r\nRRULE:FREQ=MONTHLY;BYDAY=3TU");
  expect(starts(ics, 60)).toEqual(["2026-10-20T10:00:00.000Z", "2026-11-17T10:00:00.000Z"]);
});

test("monthly BYMONTHDAY=-1 is the last day of the month", () => {
  const ics = cal("SUMMARY:Close\r\nDTSTART:20260930T100000Z\r\nRRULE:FREQ=MONTHLY;BYMONTHDAY=-1");
  expect(starts(ics, 60)).toEqual(["2026-10-31T10:00:00.000Z", "2026-11-30T10:00:00.000Z"]);
});

test("yearly keeps the time of day and honors COUNT", () => {
  const ics = cal("SUMMARY:Anniversary\r\nDTSTART:20250307T080000Z\r\nRRULE:FREQ=YEARLY;COUNT=3");
  expect(iso(ics, 800, "2026-01-01T00:00:00Z")).toEqual(["2026-03-07T08:00:00.000Z", "2027-03-07T08:00:00.000Z"]);
});

test("an unbounded daily rule expands only the requested window", () => {
  const ics = cal("SUMMARY:Daily\r\nDTSTART:20200101T090000Z\r\nRRULE:FREQ=DAILY");
  const t = Date.now();
  expect(starts(ics, 3)).toHaveLength(3);
  expect(Date.now() - t).toBeLessThan(1000);
});

test("a recurring summary is unescaped once, like a single event's", () => {
  const single = cal("SUMMARY:a\\\\nb\r\nDTSTART:20261008T090000Z");
  const recurring = cal("SUMMARY:a\\\\nb\r\nDTSTART:20261008T090000Z\r\nRRULE:FREQ=DAILY;COUNT=1");
  const expected = "a\\nb"; // backslash then n, not a newline
  expect(parseIcs(single, 3, NOW)[0].summary).toBe(expected);
  expect(parseIcs(recurring, 3, NOW)[0].summary).toBe(expected);
});

test("a RECURRENCE-ID override replaces the original occurrence", () => {
  const ics = cal(
    "UID:x1\r\nSUMMARY:Sync\r\nDTSTART:20261007T150000Z\r\nRRULE:FREQ=DAILY;COUNT=3",
    "UID:x1\r\nSUMMARY:Sync (moved)\r\nRECURRENCE-ID:20261008T150000Z\r\nDTSTART:20261008T170000Z"
  );
  const events = parseIcs(ics, 5, NOW).map((e) => `${e.summary}@${e.start!.toISOString()}`);
  expect(events).toEqual([
    "Sync@2026-10-07T15:00:00.000Z",
    "Sync (moved)@2026-10-08T17:00:00.000Z",
    "Sync@2026-10-09T15:00:00.000Z",
  ]);
});

test("properties with parameters are parsed", () => {
  const ics = cal("SUMMARY;LANGUAGE=en:Planning\r\nLOCATION;ALTREP=\"cid:x\":Room 4\r\nDTSTART:20261008T090000Z");
  const [ev] = parseIcs(ics, 3, NOW);
  expect(ev.summary).toBe("Planning");
  expect(ev.location).toBe("Room 4");
});

test("an event that started before today but is still running is included; an all-day one that ended is not", () => {
  const ics = cal(
    "SUMMARY:Conference\r\nDTSTART:20261005T090000Z\r\nDTEND:20261008T170000Z",
    "SUMMARY:Yesterday\r\nDTSTART;VALUE=DATE:20261006\r\nDTEND;VALUE=DATE:20261007"
  );
  expect(parseIcs(ics, 3, NOW).map((e) => e.summary)).toEqual(["Conference"]);
});
