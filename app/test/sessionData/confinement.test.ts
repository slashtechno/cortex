// A symlink planted in a session workspace must not let app-side file tools read or write outside it.
import { afterAll, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { ensureWorkspace } = await import("../../src/sessionData/workspacePaths.ts");
const { runWithSession } = await import("../../src/run/context.ts");
const { workspaceTools } = await import("../../src/tools/workspace.ts");
const { exportToWorkspace, importFromWorkspace, writeSessionFile, readSessionFile, sessionDir, listSessionFiles } =
  await import("../../src/sessionData/store.ts");

const outside = await mkdtemp(join(tmpdir(), "confine-outside-"));
await writeFile(join(outside, "secret.txt"), "top secret");
const workspace = await ensureWorkspace("sess-link");
const dirLink = join(workspace, "planted-dir");
const fileLink = join(workspace, "planted-file");
await rm(dirLink, { force: true });
await rm(fileLink, { force: true });
await symlink(outside, dirLink);
await symlink(join(outside, "secret.txt"), fileLink);
afterAll(async () => {
  await rm(dirLink, { force: true });
  await rm(fileLink, { force: true });
  await rm(outside, { recursive: true, force: true });
});

const find = (name: string) => workspaceTools.find((t) => t.name === name)!;
const tool = (name: string) => ({ execute: (args: unknown) => runWithSession("sess-link", () => find(name).execute(args)) });

test("workspace_read refuses a planted file symlink and a path through a planted directory symlink", async () => {
  await expect(tool("workspace_read").execute({ path: "planted-file" })).rejects.toThrow(/escapes the workspace/);
  await expect(tool("workspace_read").execute({ path: "planted-dir/secret.txt" })).rejects.toThrow(/escapes the workspace/);
});

test("workspace_write and workspace_delete cannot reach outside through a planted symlink", async () => {
  await expect(tool("workspace_write").execute({ path: "planted-dir/new.txt", content: "x" })).rejects.toThrow(/escapes/);
  await expect(tool("workspace_delete").execute({ path: "planted-dir/secret.txt" })).rejects.toThrow(/escapes/);
  expect(await readFile(join(outside, "secret.txt"), "utf-8")).toBe("top secret");
});

test("workspace_list refuses a planted directory symlink", async () => {
  await expect(tool("workspace_list").execute({ path: "planted-dir" })).rejects.toThrow(/escapes/);
});

test("importFromWorkspace will not copy a planted symlink's target into the session", async () => {
  await expect(importFromWorkspace("sess-link", "planted-file", "stolen.txt")).rejects.toThrow(/escapes/);
});

test("exportToWorkspace will not write through a planted directory symlink", async () => {
  await writeSessionFile("sess-link", "f.txt", "data");
  await expect(exportToWorkspace("sess-link", "f.txt", "planted-dir/out.txt")).rejects.toThrow(/escapes/);
});

test("session file reads reject a symlink planted inside the session directory, and listings skip it", async () => {
  await writeSessionFile("sess-inner", "ok.txt", "fine");
  await symlink(join(outside, "secret.txt"), join(sessionDir("sess-inner"), "link.txt"));
  await expect(readSessionFile("sess-inner", "link.txt")).rejects.toThrow(/escapes/);
  const paths = (await listSessionFiles("sess-inner")).map((f) => f.path);
  expect(paths).toEqual(["ok.txt"]);
});
