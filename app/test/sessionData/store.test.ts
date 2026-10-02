// Unit coverage for sessionData/store.ts — the app-only, per-session file
// store backing session_files_* and the attachments upload path. Path-
// escape rejection is the load-bearing case: everything else (CRUD,
// listing, the workspace bridge) is ordinary I/O, but a broken escape guard
// is a real filesystem-traversal vulnerability, not just a bug.
import { expect, test } from "bun:test";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";

const {
  sessionDir,
  resolveInSessionDir,
  readSessionFile,
  writeSessionFile,
  deleteSessionFile,
  listSessionFiles,
  exportToWorkspace,
  importFromWorkspace,
} = await import("../src/sessionData/store.ts");

const SESSION_DATA_PATH = process.env.CORTEX_SESSION_DATA_PATH!;
const WORKSPACE_PATH = process.env.CORTEX_WORKSPACE_PATH!;

test("resolveInSessionDir rejects any path that escapes the session's own directory", () => {
  expect(() => resolveInSessionDir("s1", "../../../etc/passwd")).toThrow(/escapes/);
  expect(() => resolveInSessionDir("s1", "/etc/passwd")).not.toThrow(); // leading "/" is stripped, not treated as absolute
  expect(resolveInSessionDir("s1", "/etc/passwd")).toBe(join(sessionDir("s1"), "etc/passwd"));
  expect(() => resolveInSessionDir("s1", "..")).toThrow(/escapes/);
});

test("write/read/list/delete round-trip within one session's directory", async () => {
  await writeSessionFile("session-crud", "notes.md", "# hello");
  expect(await readSessionFile("session-crud", "notes.md")).toBe("# hello");

  const files = await listSessionFiles("session-crud");
  expect(files).toEqual([
    expect.objectContaining({ path: "notes.md", kind: "text", createdBy: "agent" }),
  ]);

  await deleteSessionFile("session-crud", "notes.md");
  expect(await listSessionFiles("session-crud")).toEqual([]);
});

test("listSessionFiles marks uploads/ as user-created and everything else as agent-created", async () => {
  await writeSessionFile("session-createdby", "uploads/scan.txt", "u");
  await writeSessionFile("session-createdby", "report.txt", "a");

  const byPath = Object.fromEntries((await listSessionFiles("session-createdby")).map((f) => [f.path, f]));
  expect(byPath["uploads/scan.txt"].createdBy).toBe("user");
  expect(byPath["report.txt"].createdBy).toBe("agent");
});

test("two sessions' directories are fully isolated from each other", async () => {
  await writeSessionFile("session-a", "secret.txt", "a's secret");
  await writeSessionFile("session-b", "secret.txt", "b's secret");

  expect(await readSessionFile("session-a", "secret.txt")).toBe("a's secret");
  expect(await readSessionFile("session-b", "secret.txt")).toBe("b's secret");
  expect((await listSessionFiles("session-a")).map((f) => f.path)).toEqual(["secret.txt"]);
});

test("exportToWorkspace copies a session file into the shared workspace, leaving the original in place", async () => {
  await writeSessionFile("session-export", "script.py", "print('hi')");
  await exportToWorkspace("session-export", "script.py", WORKSPACE_PATH, "exported/script.py");

  const workspaceCopy = await Bun.file(join(WORKSPACE_PATH, "exported/script.py")).text();
  expect(workspaceCopy).toBe("print('hi')");
  // Original is untouched — export copies, it doesn't move.
  expect(await readSessionFile("session-export", "script.py")).toBe("print('hi')");
});

test("importFromWorkspace copies a workspace file into the session's own directory", async () => {
  await mkdir(join(WORKSPACE_PATH, "results"), { recursive: true });
  await writeFile(join(WORKSPACE_PATH, "results/out.csv"), "a,b\n1,2");

  const meta = await importFromWorkspace("session-import", WORKSPACE_PATH, "results/out.csv", "out.csv");
  expect(meta.path).toBe("out.csv");
  expect(await readSessionFile("session-import", "out.csv")).toBe("a,b\n1,2");
});

test("exportToWorkspace and importFromWorkspace reject paths that escape the workspace root", async () => {
  await writeSessionFile("session-escape", "f.txt", "x");
  await expect(exportToWorkspace("session-escape", "f.txt", WORKSPACE_PATH, "../../etc/cron.d/evil")).rejects.toThrow(
    /escapes/
  );
  await expect(importFromWorkspace("session-escape", WORKSPACE_PATH, "../../etc/passwd", "f2.txt")).rejects.toThrow(
    /escapes/
  );
});

test("cleanup: remove test session directories", async () => {
  for (const id of ["session-crud", "session-createdby", "session-a", "session-b", "session-export", "session-import", "session-escape"]) {
    await rm(join(SESSION_DATA_PATH, id), { recursive: true, force: true });
  }
  await rm(join(WORKSPACE_PATH, "exported"), { recursive: true, force: true });
  await rm(join(WORKSPACE_PATH, "results"), { recursive: true, force: true });
  expect(true).toBe(true);
});
