// Spill-file naming (per session, per field path) and retention.
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { limitToolResult, spillPath, sweepSpills, SPILL_DIR } = await import("../../src/run/toolResultLimit.ts");
const { resolveInWorkspace, SESSIONS_ROOT } = await import("../../src/sessionData/workspacePaths.ts");

const CAP = 2_000;
const read = async (sid: string, path: string) => readFile(await resolveInWorkspace(sid, path), "utf-8");

test("two oversized fields with the same key spill to different files", async () => {
  const a = "A".repeat(5_000);
  const b = "B".repeat(5_000);
  const out = (await limitToolResult("s-collide", "call", { a: { text: a }, b: { text: b } }, CAP)) as {
    a: { text: string };
    b: { text: string };
  };
  expect(out.a.text).toContain(spillPath("s-collide", "call", "a.text"));
  expect(out.b.text).toContain(spillPath("s-collide", "call", "b.text"));
  expect(await read("s-collide", spillPath("s-collide", "call", "a.text"))).toBe(a);
  expect(await read("s-collide", spillPath("s-collide", "call", "b.text"))).toBe(b);
});

test("array entries and sibling keys with similar names do not collide", async () => {
  const x = "X".repeat(5_000);
  const y = "Y".repeat(5_000);
  await limitToolResult("s-arr", "call", { a: [x], a0: y }, CAP);
  expect(await read("s-arr", spillPath("s-arr", "call", "a.0"))).toBe(x);
  expect(await read("s-arr", spillPath("s-arr", "call", "a0"))).toBe(y);
});

test("the same call id in two sessions spills to separate files", async () => {
  await limitToolResult("s-one", "same-id", "1".repeat(5_000), CAP);
  await limitToolResult("s-two", "same-id", "2".repeat(5_000), CAP);
  expect(await read("s-one", spillPath("s-one", "same-id"))).toBe("1".repeat(5_000));
  expect(await read("s-two", spillPath("s-two", "same-id"))).toBe("2".repeat(5_000));
});

test("sweepSpills removes old spill files and their empty session directory, and keeps recent ones", async () => {
  const dir = join(SESSIONS_ROOT, "ws-sweep", SPILL_DIR, "s-sweep");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "old.txt"), "old");
  const longAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  await utimes(join(dir, "old.txt"), longAgo, longAgo);

  const keepDir = join(SESSIONS_ROOT, "ws-sweep", SPILL_DIR, "s-sweep-keep");
  await mkdir(keepDir, { recursive: true });
  await writeFile(join(keepDir, "new.txt"), "new");

  await sweepSpills();

  await expect(stat(dir)).rejects.toThrow();
  expect(await readFile(join(keepDir, "new.txt"), "utf-8")).toBe("new");
});

test("sweepSpills never follows or deletes through a planted symlink or a stray file", async () => {
  const outside = await mkdtemp(join(tmpdir(), "sweep-outside-"));
  const keep = join(outside, "precious.db");
  await writeFile(keep, "data");
  const longAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  await utimes(keep, longAgo, longAgo);

  const root = await mkdtemp(join(tmpdir(), "sweep-root-"));
  const spills = join(root, "ws", SPILL_DIR);
  await mkdir(spills, { recursive: true });
  await symlink(outside, join(spills, "planted-session"));
  await writeFile(join(spills, "stray-file"), "x");
  // A sandbox can also plant the spill folder itself as a link out of its workspace.
  await mkdir(join(root, "ws2"), { recursive: true });
  await symlink(outside, join(root, "ws2", SPILL_DIR));

  await sweepSpills(1000, Date.now(), root);

  expect(await readFile(keep, "utf-8")).toBe("data");
  expect(await readFile(join(spills, "stray-file"), "utf-8")).toBe("x");
  await rm(outside, { recursive: true, force: true });
  await rm(root, { recursive: true, force: true });
});
