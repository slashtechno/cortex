// Each session has its own workspace; `shared/` is the one folder every session sees.
import { expect, test } from "bun:test";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { makeSession } from "../helpers/fixtures.ts";

const { workspaceTools } = await import("../../src/tools/workspace.ts");
const { runWithSession } = await import("../../src/run/context.ts");
const { workspaceDir, workspaceKey, SHARED_PATH, SESSIONS_ROOT } = await import(
  "../../src/sessionData/workspacePaths.ts"
);
const { updateConfigOverride } = await import("../../src/config/load.ts");
const { deleteSession } = await import("../../src/sessions/lifecycle.ts");
const { createApprovedJob } = await import("../../src/scheduler/jobs.ts");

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

test("with cross-session access off, shared/ is an ordinary folder of the session's own workspace", async () => {
  const a = makeSession().id;
  const b = makeSession().id;
  await updateConfigOverride({ sessions: { cross_session: false } });
  try {
    await tool(a, "workspace_write", { path: "shared/private.txt", content: "mine" });
    await expect(tool(b, "workspace_read", { path: "shared/private.txt" })).rejects.toThrow();
    expect(await readFile(join(workspaceDir(a), "shared", "private.txt"), "utf-8")).toBe("mine");
    await expect(stat(join(SHARED_PATH, "private.txt"))).rejects.toThrow();
  } finally {
    await updateConfigOverride({ sessions: { cross_session: true } });
  }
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
