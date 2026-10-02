// Pure: the proactive-compaction pieces — reserveTokensFor's compact_at headroom, the real-usage
// path of checkHistoryFitsBudget, and compact.ts's kept-tail boundary. No live calls.
import { expect, test } from "bun:test";
import type { Event } from "@cortex/shared";

const { reserveTokensFor, checkHistoryFitsBudget, HistoryExceedsContextError } = await import("../../src/run/tokenBudget.ts");
const { chooseCompactionBoundary } = await import("../../src/run/compact.ts");

test("reserveTokensFor widens the output reserve to compact_at headroom", () => {
  // 1M window, 65k output: the 25% headroom (262144) wins over the output reserve.
  expect(reserveTokensFor(1_048_576, 65_536, 0.75)).toBe(262_144);
  // Small window: the output reserve (half the window) is already bigger than 25% headroom.
  expect(reserveTokensFor(32_768, 65_536, 0.75)).toBe(16_384);
  expect(reserveTokensFor(1_048_576, 65_536, 0.5)).toBe(524_288);
});

test("checkHistoryFitsBudget trusts a larger provider-reported count over the estimate", () => {
  const messages = [{ role: "user" as const, content: "short" }];
  expect(() => checkHistoryFitsBudget(messages, 1_000, 500)).not.toThrow();
  expect(() => checkHistoryFitsBudget(messages, 1_000, 5_000)).toThrow(HistoryExceedsContextError);
});

function ev(seq: number, payload: Event["payload"]): Event {
  return { sessionId: "s", seq, ts: "", payload } as Event;
}
const big = (n: number) => "x".repeat(n * 4); // n estimated tokens

test("chooseCompactionBoundary keeps roughly keepRecentTokens of the newest history verbatim", () => {
  const events = [
    ev(1, { type: "user.message", text: big(100) }),
    ev(2, { type: "assistant.message", text: big(100) }),
    ev(3, { type: "tool.call", callId: "a", toolName: "t", args: {}, trust: "sandboxed" }),
    ev(4, { type: "tool.result", callId: "a", result: big(100), isError: false }),
    ev(5, { type: "assistant.message", text: big(100) }),
  ];
  // Tail budget covers 5 and 4 but not 3 — and 4 can't be kept without its call 3, so the tail
  // starts at 5 and the boundary is 4.
  expect(chooseCompactionBoundary(events, 230)).toBe(4);
  // Generous budget: nothing to summarize.
  expect(chooseCompactionBoundary(events, 100_000)).toBe(0);
  // Budget smaller than the newest event alone: nothing is worth keeping verbatim.
  expect(chooseCompactionBoundary(events, 1)).toBe(5);
});

test("chooseCompactionBoundary ignores history before a previous compaction", () => {
  const events = [
    ev(1, { type: "user.message", text: big(100) }),
    ev(2, { type: "history.compacted", summary: "s", throughSeq: 1 }),
    ev(3, { type: "user.message", text: big(100) }),
    ev(4, { type: "assistant.message", text: big(100) }),
  ];
  expect(chooseCompactionBoundary(events, 150, 1)).toBe(3);
  expect(chooseCompactionBoundary(events, 100_000, 1)).toBe(1);
});
