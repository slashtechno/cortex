// Each session has its own workspace; `shared/` is the one folder every session sees.
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, lstat, readdir, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeSession } from "../helpers/fixtures.ts";

const { workspaceTools } = await import("../../src/tools/workspace.ts");
const { runWithSession } = await import("../../src/run/context.ts");
const { workspaceDir, workspaceKey, resolveInWorkspace, SHARED_PATH, SESSIONS_ROOT, WORKSPACE_ROOT } = await import(
  "../../src/sessionData/workspacePaths.ts"
);
const { deleteSession } = await import("../../src/sessions/lifecycle.ts");
const { createApprovedJob } = await import("../../src/scheduler/jobs.ts");
const { migrateWorkspaceLayout } = await import("../../src/sessionData/workspaceMigration.ts");

const tool = (sid: string, name: string, args: unknown) =>
  runWithSession(sid, () => workspaceTools.find((t) => t.name === name)!.execute(args)) as Promise<any>;

test("one session cannot read, list or overwrite another session's workspace files", async () => {
  const a = makeSession().id;
  const b = makeSession().id;
  await tool(a, "workspace_write", { path: "notes.txt", content: "a's notes" });

  await expect(tool(b, "workspace_read", { path: "notes.txt" })).rejects.toThrow();
  expect((await tool(b, "workspace_list", { path: "" })).items.map((i: any) => i.name)).not.toContain("notes.txt");
  await expect(tool(b, "workspace_read", { path: `../${a}/notes.txt` })).rejects.toThrow(/escapes/);
  await expect(tool(b, "workspace_write", { path: `../${a}/notes.txt`, content: "x" })).rejects.toThrow(/escapes/);
  expect(await readFile(join(workspaceDir(a), "notes.txt"), "utf-8")).toBe("a's notes");
});

test("shared/ is the same folder from every session, however the path is spelled", async () => {
  const a = makeSession().id;
  const b = makeSession().id;
  await tool(a, "workspace_write", { path: "shared/hello.txt", content: "hi" });
  for (const path of ["shared/hello.txt", "/shared/hello.txt", "/workspace/shared/hello.txt"]) {
    expect((await tool(b, "workspace_read", { path })).content).toBe("hi");
  }
  expect(await readFile(join(SHARED_PATH, "hello.txt"), "utf-8")).toBe("hi");
  expect((await tool(b, "workspace_list", { path: "" })).items.map((i: any) => i.name)).toContain("shared");
});

test("/workspace/x, x and /x are the session's own x, and shared/.. cannot climb out of shared", async () => {
  const a = makeSession().id;
  await tool(a, "workspace_write", { path: "x.txt", content: "own" });
  for (const path of ["x.txt", "/x.txt", "/workspace/x.txt"]) {
    expect((await tool(a, "workspace_read", { path })).content).toBe("own");
  }
  await expect(tool(a, "workspace_read", { path: "shared/../../sessions" })).rejects.toThrow(/escapes/);
});

test("a job's runs share one workspace named for the job", async () => {
  const job = createApprovedJob({ name: "ws-job", cron: "0 8 * * *", goal: "g" });
  const run1 = makeSession({ jobId: job.id }).id;
  const run2 = makeSession({ jobId: job.id }).id;
  expect(workspaceKey(run1)).toBe(`job-${job.id}`);
  await tool(run1, "workspace_write", { path: "state.json", content: "{}" });
  expect((await tool(run2, "workspace_read", { path: "state.json" })).content).toBe("{}");
});

test("a workspace key that is not a plain name is refused", () => {
  expect(() => workspaceKey("../etc")).toThrow(/Invalid workspace key/);
});

test("deleting a chat removes its workspace; deleting a scheduled run keeps the job's", async () => {
  const chat = makeSession().id;
  await tool(chat, "workspace_write", { path: "f.txt", content: "x" });
  await deleteSession(chat);
  await expect(stat(join(SESSIONS_ROOT, chat))).rejects.toThrow();

  const job = createApprovedJob({ name: "ws-job-del", cron: "0 8 * * *", goal: "g" });
  const run = makeSession({ jobId: job.id }).id;
  await tool(run, "workspace_write", { path: "state.json", content: "{}" });
  await deleteSession(run);
  expect(await readFile(join(SESSIONS_ROOT, `job-${job.id}`, "state.json"), "utf-8")).toBe("{}");
});

test("the layout migration moves old files to shared/, keeps spill pointers resolving, and is idempotent", async () => {
  const chat = makeSession().id;
  const job = createApprovedJob({ name: "ws-job-mig", cron: "0 8 * * *", goal: "g" });
  const jobRun = makeSession({ jobId: job.id }).id;
  await writeFile(join(WORKSPACE_ROOT, "legacy-report.md"), "old file");
  await mkdir(join(WORKSPACE_ROOT, "legacy-dir"), { recursive: true });
  await writeFile(join(WORKSPACE_ROOT, "legacy-dir", "a.txt"), "nested");
  await mkdir(join(WORKSPACE_ROOT, ".attachment-pdf-tmp"), { recursive: true });
  for (const sid of [chat, jobRun, "deleted-session"]) {
    await mkdir(join(WORKSPACE_ROOT, ".tool-output", sid), { recursive: true });
    await writeFile(join(WORKSPACE_ROOT, ".tool-output", sid, "call.txt"), `spill of ${sid}`);
  }

  const first = await migrateWorkspaceLayout();
  expect(first.movedToShared).toBeGreaterThanOrEqual(2);
  expect(first.spillDirsMoved).toBe(2);
  expect(await readFile(join(SHARED_PATH, "legacy-report.md"), "utf-8")).toBe("old file");
  expect(await readFile(join(SHARED_PATH, "legacy-dir", "a.txt"), "utf-8")).toBe("nested");
  expect(await readdir(WORKSPACE_ROOT)).not.toContain(".tool-output");
  expect(await readdir(WORKSPACE_ROOT)).not.toContain(".attachment-pdf-tmp");
  // The pointer recorded in old events, `.tool-output/<sessionId>/call.txt`, still reads from the session's workspace.
  expect(await readFile(await resolveInWorkspace(chat, `.tool-output/${chat}/call.txt`), "utf-8")).toBe(`spill of ${chat}`);
  expect(await readFile(await resolveInWorkspace(jobRun, `.tool-output/${jobRun}/call.txt`), "utf-8")).toBe(`spill of ${jobRun}`);
  await expect(stat(join(SESSIONS_ROOT, "deleted-session"))).rejects.toThrow();

  expect(await migrateWorkspaceLayout()).toEqual({ movedToShared: 0, spillDirsMoved: 0 });
  expect(await readFile(join(SHARED_PATH, "legacy-report.md"), "utf-8")).toBe("old file");
});

test("the migration never walks or deletes through a symlink planted in the old workspace", async () => {
  const outside = await mkdtemp(join(tmpdir(), "mig-outside-"));
  await mkdir(join(outside, "victim"), { recursive: true });
  await writeFile(join(outside, "victim", "keep.txt"), "precious");
  const gone = join(WORKSPACE_ROOT, ".tool-output");
  await rm(gone, { recursive: true, force: true });
  // `.tool-output` itself is a link out, and a session-named entry inside a real one is too.
  await symlink(outside, gone);
  await migrateWorkspaceLayout();
  await mkdir(gone, { recursive: true });
  await symlink(join(outside, "victim"), join(gone, "planted-session"));
  await migrateWorkspaceLayout();

  expect(await readFile(join(outside, "victim", "keep.txt"), "utf-8")).toBe("precious");
  expect(await readdir(outside)).toEqual(["victim"]);
  expect(await readdir(WORKSPACE_ROOT)).not.toContain(".tool-output");
  await rm(outside, { recursive: true, force: true });
});

test("a symlink planted where sessions/ or shared/ should be is removed, not followed", async () => {
  const outside = await mkdtemp(join(tmpdir(), "mig-layout-"));
  const sessions = join(WORKSPACE_ROOT, "sessions");
  const saved = join(WORKSPACE_ROOT, "sessions-real");
  await mkdir(sessions, { recursive: true });
  await rename(sessions, saved);
  await symlink(outside, sessions);
  await migrateWorkspaceLayout();

  expect((await lstat(sessions)).isSymbolicLink()).toBe(false);
  expect(await readdir(outside)).toEqual([]);
  await rm(sessions, { recursive: true, force: true });
  await rename(saved, sessions);
  await rm(outside, { recursive: true, force: true });
});
