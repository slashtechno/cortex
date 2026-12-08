import { expect, test } from "bun:test";
import { initialWhen, toTiming } from "../src/lib/timing.ts";
import { clock, dayLabel, fromWallTime, wallTime } from "../src/lib/time.ts";

// A zone far from any test machine's, so the browser's zone never answers for it.
const ZONE = "Pacific/Kiritimati";

test("presets map to the stored schedule and back", () => {
  const cases = [
    { kind: "every", minutes: 30 },
    { kind: "every", minutes: 45 },
    { kind: "cron", expr: "5 8 * * *" },
    { kind: "cron", expr: "30 17 * * 1-5" },
    { kind: "cron", expr: "0 9 * * 3" },
    { kind: "cron", expr: "*/10 * 1 * *" },
  ] as const;
  for (const s of cases) expect(toTiming(initialWhen(s, "daily", ZONE), ZONE)).toEqual(s);
  expect(initialWhen({ kind: "every", minutes: 30 }, "daily", ZONE).when).toBe("30");
  expect(initialWhen({ kind: "every", minutes: 45 }, "daily", ZONE).when).toBe("minutes");
  expect(initialWhen({ kind: "cron", expr: "30 17 * * 1-5" }, "daily", ZONE)).toMatchObject({ when: "weekdays", time: "17:30" });
  expect(initialWhen({ kind: "cron", expr: "*/10 * 1 * *" }, "daily", ZONE).when).toBe("cron");
});

test("a once schedule keeps its time in the server's zone, and an empty field gives no schedule", () => {
  const at = Date.UTC(2026, 11, 7, 0, 2);
  // 14:02 on the 7th in Kiritimati (UTC+14) is 00:02 UTC.
  expect(initialWhen({ kind: "once", at }, "daily", ZONE).at).toBe("2026-12-07T14:02");
  expect(toTiming(initialWhen({ kind: "once", at }, "daily", ZONE), ZONE)).toEqual({ kind: "once", at });
  expect(toTiming({ ...initialWhen(undefined, "minutes", ZONE), minutes: "" }, ZONE)).toBeNull();
  expect(toTiming({ ...initialWhen(undefined, "daily", ZONE), time: "" }, ZONE)).toBeNull();
});

test("a wall time across a DST change maps to the moment the zone's clock shows it", () => {
  // Berlin moved from UTC+1 to UTC+2 at 02:00 on 29 March 2026.
  expect(fromWallTime("2026-03-29T01:30", "Europe/Berlin")).toBe(Date.UTC(2026, 2, 29, 0, 30));
  expect(fromWallTime("2026-03-29T03:30", "Europe/Berlin")).toBe(Date.UTC(2026, 2, 29, 1, 30));
  expect(wallTime(Date.UTC(2026, 2, 29, 1, 30), "Europe/Berlin")).toBe("2026-03-29T03:30");
  expect(fromWallTime("not a time", "Europe/Berlin")).toBeNaN();
});

test("day labels and clock times follow the zone's calendar, not the machine's", () => {
  const now = Date.UTC(2026, 11, 7, 12, 0); // Monday 7 Dec, 12:00 UTC; already Tuesday 02:00 in Kiritimati.
  expect(dayLabel(now - 3600_000, "UTC", now)).toBe("Today");
  expect(dayLabel(Date.UTC(2026, 11, 6, 23, 0), "UTC", now)).toBe("Yesterday");
  expect(dayLabel(Date.UTC(2026, 11, 3, 9, 0), "UTC", now)).toBe("Thu 3 Dec");
  expect(dayLabel(Date.UTC(2025, 11, 3, 9, 0), "UTC", now)).toBe("Wed 3 Dec 2025");
  // 09:00 UTC on the 7th is 23:00 on the 7th in Kiritimati: yesterday there, today in UTC.
  const late = Date.UTC(2026, 11, 7, 9, 0);
  expect(dayLabel(late, "UTC", now)).toBe("Today");
  expect(dayLabel(late, ZONE, now)).toBe("Yesterday");
  expect(clock(late, "UTC", now)).toBe("09:00");
  expect(clock(late, ZONE, now)).toBe("Mon 7 Dec, 23:00");
});
