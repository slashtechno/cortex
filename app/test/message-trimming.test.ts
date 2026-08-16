// Context-window-based history trimming (run/messages.ts's trimHistoryToBudget)
// — replaced a fixed message-count cap after the user asked for auto-detected
// context size instead. The trim boundary is now variable (depends on each
// message's estimated token size), which makes landing mid-tool-turn MORE
// likely than a fixed count, not less — this pins the two invariants that
// matter: a dangling tool-result never survives, and a genuinely pending
// tool-call (no result anywhere in the log) always does.
import { expect, test } from "bun:test";
import type { ModelMessage } from "ai";

const { trimHistoryToBudget, buildMessages } = await import("../src/run/messages.ts");
const { createSession } = await import("../src/db/sessions.ts");
const { appendEvent } = await import("../src/db/events.ts");

function userMsg(text: string): ModelMessage {
  return { role: "user", content: text };
}
function assistantMsg(text: string): ModelMessage {
  return { role: "assistant", content: text };
}
function toolCallMsg(id: string, name: string): ModelMessage {
  return { role: "assistant", content: [{ type: "tool-call", toolCallId: id, toolName: name, input: {} }] };
}
function toolResultMsg(id: string, name: string): ModelMessage {
  return {
    role: "tool",
    content: [{ type: "tool-result", toolCallId: id, toolName: name, output: { type: "json", value: "ok" } }],
  };
}

test("null budget (undetected context window) leaves history untouched", () => {
  const messages = [userMsg("a".repeat(10_000))];
  expect(trimHistoryToBudget(messages, null)).toEqual(messages);
});

test("a tiny budget landing mid multi-tool-call turn drops the orphaned tool-result, keeps everything else consistent", () => {
  // A long early turn, then a multi-tool-call turn — sized so a small
  // budget cuts squarely between the tool-call and tool-result messages of
  // the SAME turn (not just between whole turns), which is the case that
  // actually risks a dangling id.
  const messages: ModelMessage[] = [
    userMsg("a".repeat(4000)), // old, should be trimmed away
    assistantMsg("a".repeat(4000)), // old, should be trimmed away
    userMsg("do two things"),
    toolCallMsg("call-1", "tool_a"),
    toolResultMsg("call-1", "tool_a"),
    toolCallMsg("call-2", "tool_b"),
    toolResultMsg("call-2", "tool_b"),
  ];

  // Budget sized to fit only the last ~4 messages worth of tokens (roughly:
  // "do two things" + one call/result pair + a bit) — small enough to force
  // a cut inside the tool-call/tool-result pairing, not just before it.
  const trimmed = trimHistoryToBudget(messages, 40);

  const survivingCallIds = new Set(
    trimmed
      .flatMap((m) => (Array.isArray(m.content) ? (m.content as any[]) : []))
      .filter((p: any) => p.type === "tool-call")
      .map((p: any) => p.toolCallId)
  );
  const survivingResultIds = trimmed
    .flatMap((m) => (Array.isArray(m.content) ? (m.content as any[]) : []))
    .filter((p: any) => p.type === "tool-result")
    .map((p: any) => p.toolCallId);

  // The one invariant that matters: no surviving tool-result references a
  // tool-call that got trimmed away.
  for (const id of survivingResultIds) {
    expect(survivingCallIds.has(id)).toBe(true);
  }
  // And the oldest content is genuinely gone, proving trimming happened at all.
  expect(trimmed.some((m) => typeof m.content === "string" && m.content.length === 4000)).toBe(false);
});

test("a genuinely pending tool-call (no result anywhere in the log) is never dropped, even under a tiny budget", () => {
  const messages: ModelMessage[] = [
    userMsg("a".repeat(4000)), // old, should be trimmed away
    assistantMsg("a".repeat(4000)), // old, should be trimmed away
    userMsg("do something"),
    toolCallMsg("pending-call", "workspace_write"), // awaiting approval — no result event exists yet
  ];

  const trimmed = trimHistoryToBudget(messages, 20); // budget smaller than even this tail alone

  const lastMessage = trimmed.at(-1);
  expect(Array.isArray(lastMessage?.content)).toBe(true);
  expect((lastMessage!.content as any[])[0]).toMatchObject({ type: "tool-call", toolCallId: "pending-call" });
});

test("a steering message that lands mid-tool-call in the event log is reordered after the tool result, not left dangling between them", async () => {
  // Reproduces the exact seq order seen in a crashed session: tool.call is
  // appended, then a user.message races in (sent while the tool was still
  // executing / awaiting approval), then the tool.result finally lands.
  // Replayed verbatim this puts a "user" message between an open tool-call
  // and its result — AI SDK's convertToLanguageModelPrompt hard-rejects
  // that shape with AI_MissingToolResultsError regardless of the result
  // showing up later in the array.
  const s = createSession({ provider: "unconfigured-test-provider", model: "test-model" });
  appendEvent(s.id, { type: "user.message", text: "do something" });
  appendEvent(s.id, { type: "tool.call", callId: "call-1", toolName: "tool_a", args: {}, capability: null });
  appendEvent(s.id, { type: "user.message", text: "steering message sent mid tool-call" });
  appendEvent(s.id, { type: "tool.result", callId: "call-1", result: "ok", isError: false });

  const messages = await buildMessages(s.id, "unconfigured-test-provider", "test-model");

  const roles = messages.map((m) => m.role);
  const toolCallIndex = messages.findIndex(
    (m) => Array.isArray(m.content) && m.content.some((p: any) => p.type === "tool-call")
  );
  const toolResultIndex = messages.findIndex(
    (m) => Array.isArray(m.content) && m.content.some((p: any) => p.type === "tool-result")
  );
  const steeringIndex = messages.findIndex((m) => m.role === "user" && m.content === "steering message sent mid tool-call");

  // The tool-call must be immediately followed by its own tool-result — no
  // other message (user or otherwise) may sit between them.
  expect(roles[toolCallIndex + 1]).toBe("tool");
  expect(toolResultIndex).toBe(toolCallIndex + 1);
  // The steering message survives, just deferred to after the pair resolves.
  expect(steeringIndex).toBeGreaterThan(toolResultIndex);
});
