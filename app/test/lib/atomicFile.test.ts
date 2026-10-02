import { afterAll, expect, test } from "bun:test";
import { readdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readIfExists, writeAtomic } from "../../src/lib/atomicFile.ts";

const dir = await mkdtemp(join(tmpdir(), "cortex-atomic-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

test("readIfExists returns null for a missing file, text with an encoding and bytes without", async () => {
  const path = join(dir, "a.txt");
  expect(await readIfExists(path)).toBeNull();
  expect(await readIfExists(path, "utf-8")).toBeNull();
  await writeAtomic(path, "hello");
  expect(await readIfExists(path, "utf-8")).toBe("hello");
  expect((await readIfExists(path))!.toString()).toBe("hello");
});

test("readIfExists rethrows errors other than ENOENT", async () => {
  await expect(readIfExists(dir, "utf-8")).rejects.toThrow();
});

test("writeAtomic creates parent directories and applies the requested mode", async () => {
  const path = join(dir, "nested/deeper/secret.json");
  await writeAtomic(path, "{}", { mode: 0o600 });
  expect((await stat(path)).mode & 0o777).toBe(0o600);
});

test("concurrent writes to one path never interleave and leave no temp files", async () => {
  const path = join(dir, "race.txt");
  const payloads = Array.from({ length: 20 }, (_, i) => String(i).repeat(5000));
  await Promise.all(payloads.map((p) => writeAtomic(path, p)));
  expect(payloads).toContain((await readIfExists(path, "utf-8"))!);
  expect((await readdir(dir)).filter((f) => f.startsWith("race.txt.tmp"))).toEqual([]);
});

test("a failed write removes its temp file", async () => {
  const target = join(dir, "blocked");
  await writeAtomic(join(target, "inner"), "x"); // `blocked` is now a directory
  await expect(writeAtomic(target, "y")).rejects.toThrow();
  expect((await readdir(dir)).filter((f) => f.startsWith("blocked.tmp"))).toEqual([]);
});
