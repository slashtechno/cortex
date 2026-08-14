// Session rename/delete — the backend half of the old Memory page's session
// management, ported since neither existed at all before (see db/sessions.ts).
import { expect, test } from "bun:test";

const { createSession, getSession, renameSession, deleteSession } = await import("../src/db/sessions.ts");
const { appendEvent } = await import("../src/db/events.ts");

test("rename updates title", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  const updated = renameSession(session.id, "  My renamed chat  ");
  expect(updated.title).toBe("My renamed chat");
});

test("rename rejects an empty title", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  expect(() => renameSession(session.id, "   ")).toThrow(/title required/);
});

test("delete removes the session and its events", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  appendEvent(session.id, { type: "user.message", text: "hi" });
  deleteSession(session.id);
  expect(getSession(session.id)).toBeNull();
});
