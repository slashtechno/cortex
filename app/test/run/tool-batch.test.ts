// executeToolCalls and runToolAndRecordResult against the real event log; no model involved.
import { expect, test } from "bun:test";
import { z } from "zod";

const { createSession } = await import("../../src/db/sessions.ts");
const { getSnapshot } = await import("../../src/db/events.ts");
const { executeToolCalls, runToolAndRecordResult } = await import("../../src/run/toolBatch.ts");
const { buildMessages } = await import("../../src/run/messages.ts");

const allowAll = async () => ({ allowed: true });

test("an unknown tool records a call and an error result, and the model sees both next turn", async () => {
  const s = createSession({ provider: "unconfigured-test-provider", model: "test-model" });
  const outcome = await executeToolCalls(s.id, [{ toolCallId: "u1", toolName: "no_such_tool", input: { a: 1 } }], {
    toolsByName: new Map(),
    checkPermission: allowAll,
    maxToolRetries: 0,
    signal: new AbortController().signal,
  });
  expect(outcome).toBe("done");

  const types = getSnapshot(s.id)
    .map((e) => e.payload)
    .filter((p) => p.type === "tool.call" || p.type === "tool.result");
  expect(types.map((p) => p.type)).toEqual(["tool.call", "tool.result"]);

  const messages = await buildMessages(s.id, "unconfigured-test-provider", "test-model");
  const toolMessage = messages.find((m) => m.role === "tool");
  expect(JSON.stringify(toolMessage)).toContain("Unknown tool: no_such_tool");
});

test("a failing tool's error message is capped before it becomes an event", async () => {
  const s = createSession({ provider: "unconfigured-test-provider", model: "test-model" });
  const huge = "E".repeat(200_000);
  const def = {
    name: "boom",
    description: "always fails",
    inputSchema: z.object({}),
    trust: "sandboxed" as const,
    execute: async () => {
      throw new Error(huge);
    },
  };
  await runToolAndRecordResult(s.id, def, {}, "boom-1", 0);
  const result = getSnapshot(s.id)
    .map((e) => e.payload)
    .find((p) => p.type === "tool.result");
  expect(result?.type === "tool.result" && result.isError).toBe(true);
  expect(JSON.stringify(result).length).toBeLessThan(60_000);
});

test("a stop requested before the batch starts returns stopped without running anything", async () => {
  const s = createSession({ provider: "unconfigured-test-provider", model: "test-model" });
  const controller = new AbortController();
  controller.abort();
  const outcome = await executeToolCalls(s.id, [{ toolCallId: "x1", toolName: "t", input: {} }], {
    toolsByName: new Map(),
    checkPermission: allowAll,
    maxToolRetries: 0,
    signal: controller.signal,
  });
  expect(outcome).toBe("stopped");
  expect(getSnapshot(s.id).some((e) => e.payload.type === "tool.call")).toBe(false);
});
