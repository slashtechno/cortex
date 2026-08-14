// Coverage for db/chatSearch.ts — the FTS5-backed search_chats tool's
// implementation. The load-bearing case is query sanitization: FTS5's MATCH
// syntax treats quotes/operators specially, so a raw user query containing
// them must not throw or be reinterpreted as something the user didn't type.
import { expect, test } from "bun:test";

const { searchChats } = await import("../src/db/chatSearch.ts");
const { createSession } = await import("../src/db/sessions.ts");
const { appendEvent } = await import("../src/db/events.ts");

test("finds a session by a word in either a user or assistant message", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash", title: "Coffee chat" });
  appendEvent(session.id, { type: "user.message", text: "how do I brew a good pour-over" });
  appendEvent(session.id, { type: "assistant.message", text: "Use a 1:16 ratio and a slow, circular pour." });

  const byUserText = searchChats("pour-over");
  expect(byUserText.some((r) => r.sessionId === session.id)).toBe(true);
  expect(byUserText.find((r) => r.sessionId === session.id)?.sessionTitle).toBe("Coffee chat");

  const byAssistantText = searchChats("circular");
  expect(byAssistantText.some((r) => r.sessionId === session.id)).toBe(true);
});

test("does not index structured events (tool calls, artifacts) — only message text", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  appendEvent(session.id, { type: "tool.call", callId: "c1", toolName: "workspace_exec", args: { command: "uniqueneedle123" }, capability: "workspace_exec" });
  appendEvent(session.id, { type: "artifact", kind: "svg", content: "<svg>uniqueneedle123</svg>" });

  expect(searchChats("uniqueneedle123")).toEqual([]);
});

test("a query containing FTS5 special characters (quotes, operators) does not throw and does not act as an injected query", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  appendEvent(session.id, { type: "user.message", text: "totally unrelated content" });

  // The events/events_fts tables are a shared fixture across the whole test
  // suite (bunfig.toml: one DB per `bun test` invocation, not wiped between
  // files) — real English words like "hello", or even "OR"/"AND" (FTS5's
  // tokenizer is case-insensitive, so a quoted "OR" still matches the
  // common word "or" in someone else's fixture data), may legitimately
  // appear elsewhere. Using nonsense tokens instead of real SQL/FTS
  // operator words keeps this a test of "quotes/specials don't break out
  // of MATCH," not a flaky bet on what other files' fixtures contain.
  expect(() => searchChats('zzzqqqnonceword98213" ZZZFAKEOP 1=1 --')).not.toThrow();
  expect(searchChats('zzzqqqnonceword98213" ZZZFAKEOP 1=1 --')).toEqual([]);
  expect(() => searchChats("* ZZZFAKEOP ZZZOTHERFAKEOP")).not.toThrow();
  expect(() => searchChats('"unterminated')).not.toThrow();
});

test("an empty or whitespace-only query returns no results instead of matching everything", () => {
  expect(searchChats("")).toEqual([]);
  expect(searchChats("   ")).toEqual([]);
});

test("results are capped at the requested limit", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  for (let i = 0; i < 5; i++) {
    appendEvent(session.id, { type: "user.message", text: `message about kumquats number ${i}` });
  }
  expect(searchChats("kumquats", 2)).toHaveLength(2);
});
