// Session rename/delete — the backend half of the old Memory page's session
// management, ported since neither existed at all before (see db/sessions.ts).
import { expect, test } from "bun:test";
import { stat } from "node:fs/promises";

const { createSession, getSession, renameSession, deleteSession, updateSessionSettings, setTitleIfUnset, setAiTitleIfUnchanged } =
  await import("../src/db/sessions.ts");
const { appendEvent, getSnapshot } = await import("../src/db/events.ts");
const { db } = await import("../src/db/client.ts");
const { sessionDir, writeSessionFile } = await import("../src/sessionData/store.ts");

test("rename updates title", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  const updated = renameSession(session.id, "  My renamed chat  ");
  expect(updated.title).toBe("My renamed chat");
});

test("rename rejects an empty title", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  expect(() => renameSession(session.id, "   ")).toThrow(/title required/);
});

test("delete removes the session and its events", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  appendEvent(session.id, { type: "user.message", text: "hi, this is a findable message" });
  await deleteSession(session.id);
  expect(getSession(session.id)).toBeNull();
  // This test's own name promised this once before without actually checking it — asserting only
  // getSession()===null let 20 real orphaned event rows accumulate in production undetected (see
  // db/import-legacy.ts's module comment). ON DELETE CASCADE (schema migration) is what makes this
  // pass now, not application-level ordering discipline in deleteSession itself.
  expect(getSnapshot(session.id).length).toBe(0);
  const ftsHit = db
    .query<{ session_id: string }, [string]>("SELECT session_id FROM events_fts WHERE text MATCH ?")
    .all("findable");
  expect(ftsHit.some((r) => r.session_id === session.id)).toBe(false);
});

// Bypasses deleteSession() entirely — a raw DELETE is what a future admin script, migration, or
// a code path nobody remembered to route through deleteSession would actually do. The guarantee
// this test checks lives in the schema (events.session_id ON DELETE CASCADE), not in any
// particular caller's discipline, so it has to hold even when deleteSession is skipped outright.
test("events cannot outlive their session even via a raw DELETE that bypasses deleteSession()", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  appendEvent(session.id, { type: "user.message", text: "hi" });
  db.query("DELETE FROM sessions WHERE id = ?").run(session.id);
  expect(getSnapshot(session.id).length).toBe(0);
});

test("changing a session's model clears a stale reasoning effort", () => {
  const session = createSession({
    provider: "ollama-cloud",
    model: "deepseek-v4.1-flash",
    reasoningEffort: "high",
  });
  const updated = updateSessionSettings(session.id, { model: "ministral-3:8b" });
  expect(updated.reasoningEffort).toBeNull();
});

test("changing model alongside an explicit reasoning effort keeps that value", () => {
  const session = createSession({
    provider: "ollama-cloud",
    model: "deepseek-v4.1-flash",
    reasoningEffort: "high",
  });
  const updated = updateSessionSettings(session.id, { model: "deepseek-v4.1-flash", reasoningEffort: "low" });
  expect(updated.reasoningEffort).toBe("low");
});

test("setTitleIfUnset truncates a long first message and returns the title it wrote", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  const text = "a".repeat(80);
  const title = setTitleIfUnset(session.id, text);
  expect(title).toBe(`${"a".repeat(60)}…`);
  expect(getSession(session.id)!.title).toBe(title);
});

test("setTitleIfUnset is a no-op once a title is already set", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  setTitleIfUnset(session.id, "first");
  const result = setTitleIfUnset(session.id, "second");
  expect(result).toBeNull();
  expect(getSession(session.id)!.title).toBe("first");
});

test("setAiTitleIfUnchanged overwrites the fallback title with the AI one", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  const fallback = setTitleIfUnset(session.id, "what's the weather like today in nyc")!;
  setAiTitleIfUnchanged(session.id, fallback, "NYC Weather Check");
  expect(getSession(session.id)!.title).toBe("NYC Weather Check");
});

test("setAiTitleIfUnchanged does not clobber a manual rename that happened in between", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  const fallback = setTitleIfUnset(session.id, "what's the weather like today in nyc")!;
  renameSession(session.id, "My custom name");
  setAiTitleIfUnchanged(session.id, fallback, "NYC Weather Check");
  expect(getSession(session.id)!.title).toBe("My custom name");
});

test("delete also removes the session's on-disk data dir, not just its DB rows", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  await writeSessionFile(session.id, "notes.md", "# hello");
  await expect(stat(sessionDir(session.id))).resolves.toBeDefined();

  await deleteSession(session.id);
  await expect(stat(sessionDir(session.id))).rejects.toThrow();
});
