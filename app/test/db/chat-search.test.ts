// searchChats: FTS5 search over message text. Query sanitization matters because MATCH treats quotes and operators specially.
import { expect, test } from "bun:test";
import { makeSession } from "../helpers/fixtures.ts";

const { searchChats } = await import("../../src/db/chatSearch.ts");
const { appendEvent } = await import("../../src/db/events.ts");

test("finds a session by a word in either a user or assistant message", () => {
  const session = makeSession({ title: "Coffee chat"  });
  appendEvent(session.id, { type: "user.message", text: "how do I brew a good pour-over" });
  appendEvent(session.id, { type: "assistant.message", text: "Use a 1:16 ratio and a slow, circular pour." });

  const byUserText = searchChats("pour-over");
  expect(byUserText.some((r) => r.sessionId === session.id)).toBe(true);
  expect(byUserText.find((r) => r.sessionId === session.id)?.sessionTitle).toBe("Coffee chat");

  const byAssistantText = searchChats("circular");
  expect(byAssistantText.some((r) => r.sessionId === session.id)).toBe(true);
});

test("does not index structured events (tool calls, artifacts) — only message text", () => {
  const session = makeSession();
  appendEvent(session.id, { type: "tool.call", callId: "c1", toolName: "workspace_exec", args: { command: "uniqueneedle123" }, trust: "sandboxed" });
  appendEvent(session.id, { type: "artifact", kind: "svg", content: "<svg>uniqueneedle123</svg>" });

  expect(searchChats("uniqueneedle123")).toEqual([]);
});

test("a query containing FTS5 special characters (quotes, operators) does not throw and does not act as an injected query", () => {
  const session = makeSession();
  appendEvent(session.id, { type: "user.message", text: "totally unrelated content" });

  // Nonsense tokens, because real words may appear in other files' fixtures in the shared DB.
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
  const session = makeSession();
  for (let i = 0; i < 5; i++) {
    appendEvent(session.id, { type: "user.message", text: `message about kumquats number ${i}` });
  }
  expect(searchChats("kumquats", 2)).toHaveLength(2);
});
