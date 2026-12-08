import { expect, test } from "bun:test";
import { count, duration } from "../src/lib/format.ts";

test("a duration shows its two largest units, with tenths of a second under ten seconds", () => {
  expect([450, 3200, 20_000, 185_000, 7_500_000, 97_200_000, -5].map(duration)).toEqual(["450ms", "3.2s", "20s", "3m 5s", "2h 5m", "1d 3h", "0ms"]);
});

test("a count names one or many", () => {
  expect([count(0, "file"), count(1, "file"), count(2, "file"), count(1, "child task"), count(3, "entry", "entries")]).toEqual(["0 files", "1 file", "2 files", "1 child task", "3 entries"]);
});
