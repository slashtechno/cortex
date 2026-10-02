// shouldAutoContinue: which triggers get a continuation judgment under each [agent].auto_continue setting.
import { expect, test } from "bun:test";
import { shouldAutoContinue } from "../../src/run/continuation.ts";

test("shouldAutoContinue: 'always' judges every trigger, 'chat' only chat runs, 'never' none", () => {
  for (const trigger of ["chat", "scheduled", "heartbeat"] as const) {
    expect(shouldAutoContinue("always", trigger)).toBe(true);
    expect(shouldAutoContinue("never", trigger)).toBe(false);
  }
  expect(shouldAutoContinue("chat", "chat")).toBe(true);
  expect(shouldAutoContinue("chat", "scheduled")).toBe(false);
  expect(shouldAutoContinue("chat", "heartbeat")).toBe(false);
});
