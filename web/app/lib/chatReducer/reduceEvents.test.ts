import { describe, expect, test } from "bun:test";
import { reduceEvents } from "./index.ts";
import type { ChatReducerContext, ReducerEvent } from "./types.ts";
import type { Bubble, ToolBubble } from "./bubbles.ts";

const ev = (seq: number, payload: Record<string, unknown>) => ({ seq, payload }) as unknown as ReducerEvent;
const ctx = (canEditOrRetry = true): ChatReducerContext => ({ canEditOrRetry, editMessage: () => {}, retryFrom: () => {} });
const run = (events: ReducerEvent[], c = ctx()) => reduceEvents(events, c);
const user = (seq: number, extra: Record<string, unknown> = {}) => ev(seq, { type: "user.message", text: `u${seq}`, ...extra });
const toolCall = (seq: number, callId: string) => ev(seq, { type: "tool.call", callId, toolName: "t", args: {}, trust: "sandboxed" });
const toolResult = (seq: number, callId: string, result: unknown, isError = false) =>
  ev(seq, { type: "tool.result", callId, result, isError });

const roles = (bubbles: Bubble[]) => bubbles.map((b) => b.role);

describe("reduceEvents flush ordering", () => {
  test("streaming text lands as its own bubble before the next tool call", () => {
    const { bubbles } = run([
      user(1),
      ev(2, { type: "assistant.delta", ephemeral: true, text: "Hel" }),
      ev(3, { type: "assistant.delta", ephemeral: true, text: "lo" }),
      toolCall(4, "a"),
    ]);
    expect(roles(bubbles)).toEqual(["user", "assistant", "tool"]);
    expect(bubbles[1]).toMatchObject({ text: "Hello", streaming: true, seq: 2 });
  });

  test("text and reasoning still pending at the end are flushed as streaming bubbles", () => {
    const { bubbles } = run([
      user(1),
      ev(2, { type: "assistant.reasoning_delta", ephemeral: true, text: "hm" }),
      ev(3, { type: "assistant.delta", ephemeral: true, text: "partial" }),
    ]);
    expect(roles(bubbles)).toEqual(["user", "assistant", "reasoning"]);
    expect(bubbles[1]).toMatchObject({ text: "partial", streaming: true });
    expect(bubbles[2]).toMatchObject({ text: "hm", streaming: true, seq: 2 });
  });

  test("the final assistant.message replaces pending deltas instead of duplicating them", () => {
    const { bubbles } = run([
      user(1),
      ev(2, { type: "assistant.delta", ephemeral: true, text: "Hi" }),
      ev(3, { type: "assistant.message", text: "Hi there" }),
    ]);
    expect(bubbles.filter((b) => b.role === "assistant")).toHaveLength(1);
    expect(bubbles[1]).toMatchObject({ text: "Hi there", seq: 3 });
    expect((bubbles[1] as { streaming?: boolean }).streaming).toBeUndefined();
  });

  test("assistant.reasoning keeps the first delta's seq and converts elapsedMs to seconds", () => {
    const { bubbles } = run([
      ev(1, { type: "assistant.reasoning_delta", ephemeral: true, text: "a" }),
      ev(2, { type: "assistant.reasoning", text: "ab", elapsedMs: 2500 }),
    ]);
    expect(bubbles).toHaveLength(1);
    expect(bubbles[0]).toMatchObject({ role: "reasoning", text: "ab", seq: 1, elapsedSeconds: 2.5 });
  });

  test("a user message flushes pending text before the new bubble", () => {
    const { bubbles } = run([ev(1, { type: "assistant.delta", ephemeral: true, text: "x" }), user(2)]);
    expect(roles(bubbles)).toEqual(["assistant", "user"]);
  });
});

describe("reduceEvents tool results", () => {
  test("a result attaches to the bubble with its callId, not the latest one", () => {
    const { bubbles, filesRefreshKey } = run([
      user(1),
      toolCall(2, "a"),
      toolCall(3, "b"),
      toolResult(4, "a", "ra"),
      toolResult(5, "b", "rb", true),
    ]);
    const [, a, b] = bubbles as [Bubble, ToolBubble, ToolBubble];
    expect(a).toMatchObject({ callId: "a", status: "done", result: "ra", isError: false });
    expect(b).toMatchObject({ callId: "b", status: "done", result: "rb", isError: true });
    expect(filesRefreshKey).toBe(2);
  });

  test("a call with no result yet stays running", () => {
    const { bubbles } = run([user(1), toolCall(2, "a")]);
    expect(bubbles[1]).toMatchObject({ status: "running" });
  });

  test("a result for an unknown callId is ignored", () => {
    const { bubbles } = run([user(1), toolResult(2, "ghost", "x")]);
    expect(roles(bubbles)).toEqual(["user"]);
  });

  test("approval.decided marks the matching tool bubble", () => {
    const { bubbles } = run([
      user(1),
      toolCall(2, "a"),
      toolCall(3, "b"),
      ev(4, { type: "approval.decided", callId: "b", approved: false }),
    ]);
    expect((bubbles[1] as ToolBubble).approvalDecision).toBeUndefined();
    expect((bubbles[2] as ToolBubble).approvalDecision).toBe("denied");
  });

  test("artifact events push an artifact bubble and bump the files refresh key", () => {
    const { bubbles, filesRefreshKey } = run([ev(1, { type: "artifact", kind: "svg", title: "T", path: "a.svg" })]);
    expect(bubbles[0]).toMatchObject({ role: "artifact", kind: "svg", path: "a.svg", seq: 1 });
    expect(filesRefreshKey).toBe(1);
  });
});

describe("reduceEvents retry anchors", () => {
  test("bubbles in a turn retry against that turn's user message", () => {
    const { bubbles } = run([
      user(1),
      ev(2, { type: "assistant.message", text: "a" }),
      user(3),
      toolCall(4, "x"),
      ev(5, { type: "error", message: "boom", retryable: true }),
    ]);
    const retryTargets = bubbles.filter((b) => b.role !== "user").map((b) => b.retryTargetSeq);
    expect(retryTargets).toEqual([1, 3, 3]);
  });

  test("retry is withheld when the session is not editable", () => {
    const { bubbles } = run([user(1), ev(2, { type: "assistant.message", text: "a" })], ctx(false));
    expect(bubbles[1].retryTargetSeq).toBeUndefined();
    expect((bubbles[0] as { editable?: boolean }).editable).toBe(false);
  });

  test("a bubble before any user message has no anchor", () => {
    const { bubbles } = run([ev(1, { type: "assistant.message", text: "a" })]);
    expect(bubbles[0].retryTargetSeq).toBeUndefined();
  });
});

describe("reduceEvents user message origin", () => {
  test("only a person-typed message is editable", () => {
    const { bubbles } = run([user(1), user(2, { source: "heartbeat" }), user(3, { source: "continuation" })]);
    expect(bubbles.map((b) => (b as { origin?: string }).origin)).toEqual(["user", "heartbeat", "continuation"]);
    expect(bubbles.map((b) => (b as { editable?: boolean }).editable)).toEqual([true, false, false]);
    expect(bubbles.map((b) => (b as { onEdit?: unknown }).onEdit !== undefined)).toEqual([true, false, false]);
  });
});

describe("reduceEvents dividers", () => {
  test.each([
    ["history.compacted", { summary: "S" }, "History compacted", "S"],
    ["session.interrupted", { reason: "stopped" }, "Interrupted", "stopped"],
    ["process.spawned", { processId: "p", pid: 1, command: "sleep 9" }, "Started background process", "sleep 9"],
    ["secret.leak_blocked", { names: ["A", "B"] }, "Blocked a secret from being stored", "A, B"],
  ])("%s renders a divider after flushing pending text", (type, fields, label, detail) => {
    const { bubbles } = run([ev(1, { type: "assistant.delta", ephemeral: true, text: "x" }), ev(2, { type, ...fields })]);
    expect(roles(bubbles)).toEqual(["assistant", "divider"]);
    expect(bubbles[1]).toMatchObject({ label, detail, seq: 2 });
  });

  test("events that render nothing leave the transcript untouched", () => {
    const { bubbles } = run([
      user(1),
      ev(2, { type: "session.status_changed", from: null, to: "RUNNING" }),
      ev(3, { type: "secret.used", name: "K", skill: "s" }),
      ev(4, { type: "approval.requested", callId: "c", toolName: "t", args: {}, reason: "r" }),
    ]);
    expect(roles(bubbles)).toEqual(["user"]);
  });
});
