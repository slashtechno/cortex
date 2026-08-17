// Session rename/delete — the backend half of the old Memory page's session
// management, ported since neither existed at all before (see db/sessions.ts).
import { expect, test } from "bun:test";
import { stat } from "node:fs/promises";

const { createSession, getSession, renameSession, deleteSession, updateSessionSettings } = await import(
  "../src/db/sessions.ts"
);
const { appendEvent } = await import("../src/db/events.ts");
const { sessionDir, writeSessionFile } = await import("../src/sessionData/store.ts");

test("rename updates title", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  const updated = renameSession(session.id, "  My renamed chat  ");
  expect(updated.title).toBe("My renamed chat");
});

test("rename rejects an empty title", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  expect(() => renameSession(session.id, "   ")).toThrow(/title required/);
});

test("delete removes the session and its events", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  appendEvent(session.id, { type: "user.message", text: "hi" });
  await deleteSession(session.id);
  expect(getSession(session.id)).toBeNull();
});

test("changing a session's model clears a stale reasoning effort", () => {
  const session = createSession({
    provider: "ollama-cloud",
    model: "deepseek-v4-flash",
    reasoningEffort: "high",
  });
  const updated = updateSessionSettings(session.id, { model: "ministral-3:8b" });
  expect(updated.reasoningEffort).toBeNull();
});

test("changing model alongside an explicit reasoning effort keeps that value", () => {
  const session = createSession({
    provider: "ollama-cloud",
    model: "deepseek-v4-flash",
    reasoningEffort: "high",
  });
  const updated = updateSessionSettings(session.id, { model: "deepseek-v4-flash", reasoningEffort: "low" });
  expect(updated.reasoningEffort).toBe("low");
});

test("delete also removes the session's on-disk data dir, not just its DB rows", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  await writeSessionFile(session.id, "notes.md", "# hello");
  await expect(stat(sessionDir(session.id))).resolves.toBeDefined();

  await deleteSession(session.id);
  await expect(stat(sessionDir(session.id))).rejects.toThrow();
});
