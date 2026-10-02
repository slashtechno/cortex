import { describe, expect, test } from "bun:test";
import { describeActivity } from "./StatusLine.tsx";

type E = Parameters<typeof describeActivity>[0][number];
const ev = (n: number, payload: Record<string, unknown>) => ({ seq: n, ts: `2026-01-01T00:00:${String(n).padStart(2, "0")}Z`, payload }) as unknown as E;

describe("describeActivity", () => {
  test("empty log has no activity", () => expect(describeActivity([])).toBeNull());

  test("an unresolved tool call is reported with its own start time", () => {
    const events = [ev(1, { type: "user.message", text: "x" }), ev(2, { type: "tool.call", callId: "a", toolName: "browser_open", args: {}, trust: "egress" })];
    expect(describeActivity(events)).toEqual({ label: "Calling `browser_open`", sinceTs: events[1].ts });
  });

  test("nothing is reported once the tool result lands", () => {
    const events = [ev(1, { type: "tool.call", callId: "a", toolName: "t", args: {}, trust: "sandboxed" }), ev(2, { type: "tool.result", callId: "a", result: 1, isError: false })];
    expect(describeActivity(events)).toBeNull();
  });

  test("a delta streak is timed from its first chunk, not the latest", () => {
    const events = [
      ev(1, { type: "user.message", text: "x" }),
      ev(2, { type: "assistant.delta", ephemeral: true, text: "a" }),
      ev(3, { type: "assistant.delta", ephemeral: true, text: "b" }),
      ev(4, { type: "assistant.delta", ephemeral: true, text: "c" }),
    ];
    expect(describeActivity(events)).toEqual({ label: "Writing", sinceTs: events[1].ts });
  });

  test("reasoning deltas read as Thinking and a different delta type ends the streak", () => {
    const events = [
      ev(1, { type: "assistant.reasoning_delta", ephemeral: true, text: "a" }),
      ev(2, { type: "assistant.delta", ephemeral: true, text: "b" }),
      ev(3, { type: "assistant.reasoning_delta", ephemeral: true, text: "c" }),
    ];
    expect(describeActivity(events)).toEqual({ label: "Thinking", sinceTs: events[2].ts });
  });

  test("a fresh user message reads as Thinking", () => {
    const events = [ev(1, { type: "user.message", text: "x" })];
    expect(describeActivity(events)).toEqual({ label: "Thinking", sinceTs: events[0].ts });
  });

  test("a finished assistant message ends the activity", () => {
    expect(describeActivity([ev(1, { type: "user.message", text: "x" }), ev(2, { type: "assistant.message", text: "y" })])).toBeNull();
  });
});
