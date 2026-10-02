// Turn-ending classification: only finishReason "stop" counts as finished; cut-off or abnormal ends never become FINISHED.
import { expect, test } from "bun:test";
import { shouldAutoCompact } from "../../src/run/loop.ts";
import { classifyNoToolCallEnd } from "../../src/run/retryClassify.ts";

test("stop is a legitimate finish", () => {
  expect(classifyNoToolCallEnd("stop")).toEqual({ finished: true, retry: false });
});

test("length (output-token cutoff) retries in-run but is not scheduler-retryable", () => {
  // retry: true — the loop gives the turn a bounded chance to continue.
  // retryable: false — a still-truncating model is deterministic; the scheduler must not
  // reschedule a doomed job every 30 min (see tick.ts's retryLaterIfTransientFailure).
  expect(classifyNoToolCallEnd("length")).toEqual({ finished: false, retry: true });
});

test("other / missing finishReason are in-run retries, not scheduler-retryable", () => {
  for (const reason of ["other", undefined] as const) {
    expect(classifyNoToolCallEnd(reason)).toEqual({ finished: false, retry: true });
  }
});

test("content-filter and error are hard failures — retrying won't help", () => {
  for (const reason of ["content-filter", "error"] as const) {
    expect(classifyNoToolCallEnd(reason)).toEqual({ finished: false, retry: false });
  }
});

test("tool-calls with no calls captured is a hard failure (defensive)", () => {
  expect(classifyNoToolCallEnd("tool-calls")).toEqual({ finished: false, retry: false });
});

test("shouldAutoCompact: 'always' auto-compacts every trigger", () => {
  for (const trigger of ["chat", "scheduled", "heartbeat"] as const) {
    expect(shouldAutoCompact("always", trigger)).toBe(true);
  }
});

test("shouldAutoCompact: 'never' never auto-compacts, regardless of trigger", () => {
  for (const trigger of ["chat", "scheduled", "heartbeat"] as const) {
    expect(shouldAutoCompact("never", trigger)).toBe(false);
  }
});

test("shouldAutoCompact: 'automated' auto-compacts scheduled/heartbeat but not chat", () => {
  expect(shouldAutoCompact("automated", "chat")).toBe(false);
  expect(shouldAutoCompact("automated", "scheduled")).toBe(true);
  expect(shouldAutoCompact("automated", "heartbeat")).toBe(true);
});
