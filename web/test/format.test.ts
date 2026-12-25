import { expect, test } from "bun:test";
import { count, duration } from "../src/lib/format.ts";
import { shortNames } from "../src/lib/files.ts";

test("a duration shows its two largest units, with tenths of a second under ten seconds", () => {
  expect([450, 3200, 20_000, 185_000, 7_500_000, 97_200_000, -5].map(duration)).toEqual(["450ms", "3.2s", "20s", "3m 5s", "2h 5m", "1d 3h", "0ms"]);
});

test("a count names one or many", () => {
  expect([count(0, "file"), count(1, "file"), count(2, "file"), count(1, "child task"), count(3, "entry", "entries")]).toEqual(["0 files", "1 file", "2 files", "1 child task", "3 entries"]);
});

test("shortNames tells same-named files apart by their nearest folders", () => {
  // A file at the top of the task's folder never shows the folder's id.
  expect([...shortNames(["projects/home/t_1/notes.md", "projects/home/t_1/pack/notes.md"], "projects/home/t_1").values()]).toEqual(["notes.md", "pack/notes.md"]);
  const names = shortNames(["p/t/a/index.html", "p/t/b/index.html", "p/t/shots/a.png", "p/x/b/index.html"]);
  expect([...names.values()]).toEqual(["a/index.html", "t/b/index.html", "a.png", "x/b/index.html"]);
});
