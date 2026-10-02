import { afterAll, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { confineToDir } = await import("../../src/lib/confine.ts");

const root = await mkdtemp(join(tmpdir(), "confine-"));
const base = join(root, "base");
const outside = join(root, "outside");
await mkdir(base, { recursive: true });
await mkdir(outside, { recursive: true });
await writeFile(join(outside, "secret.txt"), "secret");
await symlink(outside, join(base, "dirlink"));
await symlink(join(outside, "secret.txt"), join(base, "filelink"));
await mkdir(join(base, "real"), { recursive: true });
afterAll(() => rm(root, { recursive: true, force: true }));

test("a normal path, including one that does not exist yet, resolves under the base", async () => {
  expect(await confineToDir(base, "real/new.txt")).toEndWith("/base/real/new.txt");
  expect(await confineToDir(base, "")).toEndWith("/base");
});

test("lexical escapes are rejected with the label", async () => {
  await expect(confineToDir(base, "../outside/secret.txt", "the thing")).rejects.toThrow(/escapes the thing/);
});

test("a symlinked directory pointing outside is rejected for reads and for new files under it", async () => {
  await expect(confineToDir(base, "dirlink/secret.txt")).rejects.toThrow(/escapes/);
  await expect(confineToDir(base, "dirlink/new.txt")).rejects.toThrow(/escapes/);
});

test("a symlinked file pointing outside is rejected", async () => {
  await expect(confineToDir(base, "filelink")).rejects.toThrow(/escapes/);
});
