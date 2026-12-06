import { expect, test } from "bun:test";
import { initialWhen, toSchedule } from "../src/lib/schedule.ts";

test("presets map to the stored schedule and back", () => {
  const cases = [
    { kind: "every", minutes: 30 },
    { kind: "every", minutes: 45 },
    { kind: "cron", expr: "5 8 * * *" },
    { kind: "cron", expr: "30 17 * * 1-5" },
    { kind: "cron", expr: "0 9 * * 3" },
    { kind: "cron", expr: "*/10 * 1 * *" },
  ] as const;
  for (const s of cases) expect(toSchedule(initialWhen(s, "daily"))).toEqual(s);
  expect(initialWhen({ kind: "every", minutes: 30 }, "daily").when).toBe("30");
  expect(initialWhen({ kind: "every", minutes: 45 }, "daily").when).toBe("minutes");
  expect(initialWhen({ kind: "cron", expr: "30 17 * * 1-5" }, "daily")).toMatchObject({ when: "weekdays", time: "17:30" });
  expect(initialWhen({ kind: "cron", expr: "*/10 * 1 * *" }, "daily").when).toBe("cron");
});

test("a once schedule keeps its time, and an empty field gives no schedule", () => {
  const at = new Date(2026, 11, 7, 14, 2).getTime();
  expect(toSchedule(initialWhen({ kind: "once", at }, "daily"))).toEqual({ kind: "once", at });
  expect(toSchedule({ ...initialWhen(undefined, "minutes"), minutes: "" })).toBeNull();
  expect(toSchedule({ ...initialWhen(undefined, "daily"), time: "" })).toBeNull();
});
