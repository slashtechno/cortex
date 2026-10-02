// Over-budget history fails with HistoryExceedsContextError, and buildMessages repairs or reorders events that would break the model API.
import { expect, test } from "bun:test";
import type { ModelMessage, ToolCallPart, ToolResultPart } from "ai";

const { repairOrphanedToolResults, buildMessages } = await import("../../src/run/messages.ts");
const { checkHistoryFitsBudget, HistoryExceedsContextError } = await import("../../src/run/tokenBudget.ts");
const { createSession } = await import("../../src/db/sessions.ts");
const { appendEvent } = await import("../../src/db/events.ts");

function userMsg(text: string): ModelMessage {
  return { role: "user", content: text };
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

test("null budget (undetected context window) never throws, regardless of size", () => {
  const messages = [userMsg("a".repeat(10_000))];
  expect(() => checkHistoryFitsBudget(messages, null)).not.toThrow();
});

test("history within budget doesn't throw", () => {
  const messages = [userMsg("short")];
  expect(() => checkHistoryFitsBudget(messages, 1000)).not.toThrow();
});

test("history over budget throws HistoryExceedsContextError", () => {
  const messages = [userMsg("a".repeat(10_000))];
  expect(() => checkHistoryFitsBudget(messages, 10)).toThrow(HistoryExceedsContextError);
});

test("repairOrphanedToolResults drops a tool-result whose tool-call isn't present", () => {
  const messages: ModelMessage[] = [
    userMsg("do two things"),
    toolCallMsg("call-1", "tool_a"),
    toolResultMsg("call-1", "tool_a"),
    toolResultMsg("call-2", "tool_b"), // orphaned — no matching call-2 in this slice
  ];

  const repaired = repairOrphanedToolResults(messages);

  const survivingResultIds = repaired
    .flatMap((m) => (Array.isArray(m.content) ? (m.content as (ToolCallPart | ToolResultPart)[]) : []))
    .filter((p): p is ToolResultPart => p.type === "tool-result")
    .map((p) => p.toolCallId);
  expect(survivingResultIds).toEqual(["call-1"]);
});

test("a genuinely pending tool-call (no result anywhere) is never dropped by repair", () => {
  const messages: ModelMessage[] = [userMsg("do something"), toolCallMsg("pending-call", "workspace_write")];

  const repaired = repairOrphanedToolResults(messages);

  const lastMessage = repaired.at(-1);
  expect(Array.isArray(lastMessage?.content)).toBe(true);
  expect((lastMessage!.content as any[])[0]).toMatchObject({ type: "tool-call", toolCallId: "pending-call" });
});

test("a steering message that lands mid-tool-call in the event log is reordered after the tool result, not left dangling between them", async () => {
  // Replayed verbatim, the user message would sit between an open tool-call and its result, which the AI SDK rejects.
  const s = createSession({ provider: "unconfigured-test-provider", model: "test-model" });
  appendEvent(s.id, { type: "user.message", text: "do something" });
  appendEvent(s.id, { type: "tool.call", callId: "call-1", toolName: "tool_a", args: {}, trust: "sandboxed" });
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

  expect(roles[toolCallIndex + 1]).toBe("tool");
  expect(toolResultIndex).toBe(toolCallIndex + 1);
  expect(steeringIndex).toBeGreaterThan(toolResultIndex);
});

test("buildMessages replays a compacted summary in place of history through throughSeq", async () => {
  const s = createSession({ provider: "unconfigured-test-provider", model: "test-model" });
  appendEvent(s.id, { type: "user.message", text: "old message, should be replaced by the summary" });
  const assistantEvent = appendEvent(s.id, { type: "assistant.message", text: "old reply" });
  appendEvent(s.id, { type: "history.compacted", summary: "Summary of earlier work.", throughSeq: assistantEvent.seq });
  appendEvent(s.id, { type: "user.message", text: "new message after compaction" });

  const messages = await buildMessages(s.id, "unconfigured-test-provider", "test-model");

  expect(messages[0]).toEqual({ role: "user", content: "[Earlier conversation summary]\n\nSummary of earlier work." });
  expect(messages.some((m) => m.content === "old message, should be replaced by the summary")).toBe(false);
  expect(messages.some((m) => m.content === "new message after compaction")).toBe(true);
});
