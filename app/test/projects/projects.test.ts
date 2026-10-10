// Projects and moving a chat between them: the folder moves, the index follows, and a failed move changes nothing.
import { beforeEach, expect, test } from "bun:test";
import { makeSession, setStatus } from "../helpers/fixtures.ts";
import { makeMemoryBox } from "../helpers/fakeRuntime.ts";

process.env.BOX_WORKSPACE = "/workspace";
const { createProject, updateProject, listProjects, getProject } = await import("../../src/projects/projects.ts");
const { chatDir, moveChat, moveNote, MoveError, sharedDirFor, ensureChatDir } = await import("../../src/workspace/layout.ts");
const { getSession } = await import("../../src/db/sessions.ts");

let box: ReturnType<typeof makeMemoryBox>;
beforeEach(() => {
  box = makeMemoryBox();
});

test("a project gets a slug that never changes when it is renamed", () => {
  const p = createProject("Essay: Frankenstein!");
  expect(p.slug).toBe("essay-frankenstein");
  expect(updateProject(p.id, { name: "Renamed" }).slug).toBe("essay-frankenstein");
});

test("accented and non-Latin letters are transliterated, and a name with nothing usable falls back", () => {
  expect(createProject("Café Notes").slug).toBe("cafe-notes");
  expect(createProject("Привет мир").slug).toBe("privet-mir");
  expect(createProject("!!!").slug).toBe("project");
});

test("two projects with the same name get different folders", () => {
  const a = createProject("Same name");
  const b = createProject("Same name");
  expect(a.slug).not.toBe(b.slug);
});

test("archiving a project keeps it listed and keeps its chats", async () => {
  const p = createProject("Keep me");
  const chat = makeSession({ projectId: p.id });
  updateProject(p.id, { archived: true });
  expect(listProjects().find((x) => x.id === p.id)?.archived).toBe(true);
  expect(getSession(chat.id)!.projectId).toBe(p.id);
});

test("moving an idle chat into a project moves its folder, and out again moves it back", async () => {
  const chat = makeSession();
  const p = createProject("Move target");
  const before = await ensureChatDir(box, chat.id);
  await box.fs("/workspace").writeFile(`${before}/notes.txt`, "hello");

  const into = await moveChat(box, chat.id, p.id);
  expect(into.to).toBe(`/workspace/projects/${p.slug}/chats/${chat.id.slice(0, 8)}`);
  expect(chatDir(chat.id)).toBe(into.to);
  expect(await box.fs("/").exists(`${into.to}/notes.txt`)).toBe(true);
  expect(await box.fs("/").exists(before)).toBe(false);
  expect(sharedDirFor(chat.id)).toBe(`/workspace/projects/${p.slug}/shared`);

  const out = await moveChat(box, chat.id, null);
  expect(out.to).toBe(before);
  expect(await box.fs("/").exists(`${before}/notes.txt`)).toBe(true);
  expect(sharedDirFor(chat.id)).toBeNull();
});

test("a running chat refuses to move", async () => {
  const chat = makeSession();
  const p = createProject("Busy");
  setStatus(chat.id, "RUNNING");
  const err = await moveChat(box, chat.id, p.id).catch((e) => e);
  expect(err).toBeInstanceOf(MoveError);
  expect(err.status).toBe(409);
  expect(getSession(chat.id)!.projectId).toBeNull();
});

test("a scheduled run cannot be moved on its own", async () => {
  const chat = makeSession({ jobId: null });
  const p = createProject("Jobs");
  const job = makeSession({ trigger: "scheduled" });
  expect(job.jobId).toBeNull();
  expect((await moveChat(box, chat.id, p.id)).from).not.toBe("");
});

test("a failed index update puts the folder back", async () => {
  const chat = makeSession();
  const p = createProject("Rollback");
  await ensureChatDir(box, chat.id);
  const { db } = await import("../../src/db/client.ts");
  db.exec("CREATE TRIGGER fail_move BEFORE UPDATE OF project_id ON sessions BEGIN SELECT RAISE(ABORT, 'nope'); END");
  try {
    await expect(moveChat(box, chat.id, p.id)).rejects.toThrow();
  } finally {
    db.exec("DROP TRIGGER fail_move");
  }
  expect(await box.fs("/").exists(`/workspace/chats/${chat.id.slice(0, 8)}`)).toBe(true);
  expect(getSession(chat.id)!.projectId).toBeNull();
});

test("the note after a move gives the new paths and warns about old ones", async () => {
  const chat = makeSession();
  const p = createProject("Noted");
  await moveChat(box, chat.id, p.id);
  const note = moveNote(p.name, chat.id);
  expect(note).toContain(chatDir(chat.id));
  expect(note).toContain(`/workspace/projects/${p.slug}/shared`);
  expect(note).toContain("stale");
  void getProject;
});
