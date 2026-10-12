// Deleting a chat or project: the run, the index rows, the folder, and whatever pointed at them are gone; neighbours are untouched.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { installFakes } from "../helpers/fakeRuntime.ts";
import { makeSession, setStatus } from "../helpers/fixtures.ts";
import { mockSrcModule } from "../helpers/mockModule.ts";

process.env.BOX_WORKSPACE = "/workspace";
// The real one runs the agent-browser CLI.
await mockSrcModule("browser/agentBrowser.ts", () => ({ closeSession: async () => {} }));
const { db } = await import("../../src/db/client.ts");
const { createProject } = await import("../../src/projects/projects.ts");
const { addMemory, listMemory } = await import("../../src/memory/memory.ts");
const { reindexChat, searchChats } = await import("../../src/db/chatSearch.ts");
const { getSession, setConversationId } = await import("../../src/db/sessions.ts");
const { chatDir, ensureChatDir } = await import("../../src/workspace/layout.ts");
const { deleteChat, deleteProject, projectImpact } = await import("../../src/sessions/delete.ts");
const { ChatError } = await import("../../src/errors.ts");
const { proposeApp, getApp } = await import("../../src/apps/store.ts");
const { setHeartbeat } = await import("../../src/db/heartbeat.ts");

let fakes: ReturnType<typeof installFakes>;
beforeEach(() => {
  fakes = installFakes();
});
// A refused delete leaves its running chat behind; later files in this process must not see it.
afterEach(() => {
  db.query("UPDATE sessions SET status = 'IDLE'").run();
});

async function chatWithFiles(projectId?: string) {
  const s = makeSession({ projectId });
  setConversationId(s.id, `conv-${s.id}`);
  const dir = await ensureChatDir(fakes.box, s.id);
  await fakes.box.fs("/workspace").writeFile(`${dir}/notes.txt`, "hi");
  reindexChat(s.id, [{ kind: "user", text: "zebrafish migration" }] as never);
  db.query("INSERT INTO secret_uses (name, session_id, tool, call_id, used_at) VALUES ('K', ?, 'bash', 'c', ?)").run(s.id, new Date().toISOString());
  db.query("INSERT INTO events (session_id, seq, ts, type, payload) VALUES (?, 1, ?, 'user_message', '{}')").run(s.id, new Date().toISOString());
  return { s, dir };
}
const count = (sql: string, ...p: string[]) => db.query<{ n: number }, string[]>(sql).get(...p)!.n;

test("deleting a chat removes its run, search rows, events and folder, and leaves other chats alone", async () => {
  const a = await chatWithFiles();
  const b = await chatWithFiles();
  expect(searchChats("zebrafish", 10).length).toBeGreaterThan(1);

  await deleteChat(a.s.id);

  expect(getSession(a.s.id)).toBeNull();
  expect(fakes.runtime.deleted).toEqual([`conv-${a.s.id}`]);
  expect(await fakes.box.fs("/workspace").exists(a.dir)).toBe(false);
  expect(count("SELECT COUNT(*) AS n FROM chat_fts WHERE session_id = ?", a.s.id)).toBe(0);
  expect(count("SELECT COUNT(*) AS n FROM events WHERE session_id = ?", a.s.id)).toBe(0);
  expect(count("SELECT COUNT(*) AS n FROM secret_uses WHERE session_id = ?", a.s.id)).toBe(0);
  expect(getSession(b.s.id)).not.toBeNull();
  expect(await fakes.box.fs("/workspace").exists(`${b.dir}/notes.txt`)).toBe(true);
  expect(count("SELECT COUNT(*) AS n FROM chat_fts WHERE session_id = ?", b.s.id)).toBe(1);
});

test("a running chat is refused and nothing is removed", async () => {
  const { s, dir } = await chatWithFiles();
  setStatus(s.id, "RUNNING");
  const err = await deleteChat(s.id).catch((e) => e);
  expect(err).toBeInstanceOf(ChatError);
  expect(err.status).toBe(409);
  expect(getSession(s.id)).not.toBeNull();
  expect(await fakes.box.fs("/workspace").exists(`${dir}/notes.txt`)).toBe(true);
  expect(fakes.runtime.deleted).toEqual([]);
});

test("a run store that is still working turns into a 409 and nothing else is removed", async () => {
  const { s, dir } = await chatWithFiles();
  fakes.runtime.busy = true;
  const err = await deleteChat(s.id).catch((e) => e);
  expect(err).toBeInstanceOf(ChatError);
  expect(err.status).toBe(409);
  expect(getSession(s.id)).not.toBeNull();
  expect(await fakes.box.fs("/workspace").exists(`${dir}/notes.txt`)).toBe(true);
});

test("an unknown chat is a 404, and deleting twice is the same as once", async () => {
  expect((await deleteChat("nope").catch((e) => e)).status).toBe(404);
  const { s } = await chatWithFiles();
  await deleteChat(s.id);
  expect((await deleteChat(s.id).catch((e) => e)).status).toBe(404);
});

test("deleting a chat deletes its heartbeat job but not the job that started it", async () => {
  const { s } = await chatWithFiles();
  setHeartbeat(s.id, { enabled: true });
  db.query("INSERT INTO jobs (id, name, cron, goal, created_at) VALUES ('j2', 'starter job', '* * * * *', 'g', ?)").run(new Date().toISOString());
  db.query("UPDATE sessions SET job_id = 'j2' WHERE id = ?").run(s.id);
  expect(count("SELECT COUNT(*) AS n FROM jobs WHERE target_session_id = ?", s.id)).toBe(1);
  await deleteChat(s.id);
  expect(count("SELECT COUNT(*) AS n FROM jobs WHERE target_session_id = ?", s.id)).toBe(0);
  expect(count("SELECT COUNT(*) AS n FROM jobs WHERE id = 'j2'")).toBe(1);
});

test("an app the chat proposed keeps running unless it lives in the chat's folder", async () => {
  const { s, dir } = await chatWithFiles();
  const elsewhere = proposeApp({ name: "Elsewhere", command: "bun start", directory: "/workspace/apps/elsewhere", port: 9101, sessionId: s.id });
  const inside = proposeApp({ name: "Inside", command: "bun start", directory: `${dir}/app`, port: 9102, sessionId: s.id });
  await deleteChat(s.id);
  expect(getApp(elsewhere.id)?.sessionId).toBeNull();
  expect(getApp(inside.id)).toBeNull();
});

test("deleting a project removes its chats (archived too), jobs, notes and folder", async () => {
  const p = createProject("Doomed");
  const other = createProject("Survivor");
  const a = await chatWithFiles(p.id);
  const archived = await chatWithFiles(p.id);
  db.query("UPDATE sessions SET archived = 1 WHERE id = ?").run(archived.s.id);
  const keep = await chatWithFiles(other.id);
  await fakes.box.fs("/workspace").writeFile(`/workspace/projects/${p.slug}/shared/plan.md`, "x");
  addMemory("goes with the project", p.slug);
  addMemory("stays");
  db.query("INSERT INTO jobs (id, name, cron, goal, created_at, project_id) VALUES ('j1', 'doomed job', '* * * * *', 'g', ?, ?)").run(
    new Date().toISOString(),
    p.id
  );

  expect(projectImpact(p.id)).toEqual({ chats: 2, jobs: 1, notes: 1, apps: 0 });
  await deleteProject(p.id);

  expect(getSession(a.s.id)).toBeNull();
  expect(getSession(archived.s.id)).toBeNull();
  expect(count("SELECT COUNT(*) AS n FROM projects WHERE id = ?", p.id)).toBe(0);
  expect(count("SELECT COUNT(*) AS n FROM jobs WHERE id = 'j1'")).toBe(0);
  expect(listMemory().map((m) => m.text)).not.toContain("goes with the project");
  expect(listMemory().map((m) => m.text)).toContain("stays");
  expect(await fakes.box.fs("/workspace").exists(`/workspace/projects/${p.slug}`)).toBe(false);
  expect(getSession(keep.s.id)).not.toBeNull();
  expect(await fakes.box.fs("/workspace").exists(`${keep.dir}/notes.txt`)).toBe(true);
  expect(chatDir(keep.s.id)).toContain(other.slug);
});

test("a project with a running chat is refused before anything is removed", async () => {
  const p = createProject("Busy project");
  const a = await chatWithFiles(p.id);
  const b = await chatWithFiles(p.id);
  setStatus(b.s.id, "RUNNING");
  const err = await deleteProject(p.id).catch((e) => e);
  expect(err.status).toBe(409);
  expect(getSession(a.s.id)).not.toBeNull();
  expect(await fakes.box.fs("/workspace").exists(`${a.dir}/notes.txt`)).toBe(true);
});

test("a chat that never ran has no conversation to delete", async () => {
  const s = makeSession({});
  db.query("UPDATE sessions SET conversation_id = NULL WHERE id = ?").run(s.id);
  await deleteChat(s.id);
  expect(getSession(s.id)).toBeNull();
  expect(fakes.runtime.deleted).toEqual([]);
});

test("the project impact counts chats' heartbeats and apps in the project folder", async () => {
  const p = createProject("Counted");
  const { s } = await chatWithFiles(p.id);
  setHeartbeat(s.id, { enabled: true, intervalMinutes: 30 });
  expect(projectImpact(p.id)).toEqual({ chats: 1, jobs: 1, notes: 0, apps: 0 });
});
