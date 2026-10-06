// runLoop state transitions driven by a scripted model. The real-provider run is in live/run-loop.test.ts.
import { expect, test } from "bun:test";
import { z } from "zod";
import { useConfigOverride } from "../helpers/config.ts";
import { makeSession } from "../helpers/fixtures.ts";
import { MOCK_MODEL, MOCK_PROVIDER, runWithMockModel, scriptedModel, stallingModel } from "../helpers/mockModel.ts";

const { getSession } = await import("../../src/db/sessions.ts");
const { appendEvent, getSnapshot } = await import("../../src/db/events.ts");

// A text-only stop would otherwise ask the live classifier whether the model finished.
useConfigOverride("agent", { auto_continue: "never" });

const newSession = () => {
  const s = makeSession({ provider: MOCK_PROVIDER, model: MOCK_MODEL });
  appendEvent(s.id, { type: "user.message", text: "go" });
  return s;
};

const lookupTool = (executed: string[], trust: "sandboxed" | "egress" = "sandboxed") => ({
  name: "lookup",
  description: "Look up a fact about a country by name",
  inputSchema: z.object({ country: z.string() }),
  trust,
  execute: async (args: any) => {
    executed.push(args.country);
    return { capital: "some-capital" };
  },
});

test("a plain conversation with no tools reaches FINISHED", async () => {
  const s = newSession();
  await runWithMockModel(s.id, scriptedModel([{ text: "loop works" }]), []);
  expect(getSession(s.id)!.status).toBe("FINISHED");
  expect(getSnapshot(s.id).some((e) => e.payload.type === "assistant.message")).toBe(true);
});

test("an ungated tool call executes and the run finishes", async () => {
  const s = newSession();
  const executed: string[] = [];
  await runWithMockModel(s.id, scriptedModel([{ calls: [{ name: "lookup", input: { country: "france" } }] }, { text: "Paris" }]), [
    lookupTool(executed),
  ]);
  expect(executed).toEqual(["france"]);
  expect(getSession(s.id)!.status).toBe("FINISHED");
});

test("a gated tool call pauses for approval and does not execute", async () => {
  const s = newSession();
  const executed: string[] = [];
  await runWithMockModel(s.id, scriptedModel([{ calls: [{ name: "lookup", input: { country: "france" } }] }]), [lookupTool(executed, "egress")], {
    permission: async (_sid, call) => ({ allowed: call.trust === "sandboxed" }),
  });
  expect(getSession(s.id)!.status).toBe("WAITING_FOR_CONFIRMATION");
  expect(executed).toEqual([]);
  expect(getSnapshot(s.id).filter((e) => e.payload.type === "approval.requested")).toHaveLength(1);
});

test("aborting mid-run reaches ERROR, not a silent clean finish", async () => {
  const s = newSession();
  const controller = new AbortController();
  const run = runWithMockModel(s.id, stallingModel(), [], { signal: controller.signal });
  setTimeout(() => controller.abort(), 100);
  await run;
  expect(getSession(s.id)!.status).toBe("ERROR");
});

test("multiple tool calls in one turn all run and every call has a result", async () => {
  const s = newSession();
  const executed: string[] = [];
  const calls = ["france", "japan"].map((country) => ({ name: "lookup", input: { country } }));
  await runWithMockModel(s.id, scriptedModel([{ calls }, { text: "done" }]), [lookupTool(executed)]);

  expect(executed).toEqual(["france", "japan"]);
  expect(getSession(s.id)!.status).toBe("FINISHED");
  const events = getSnapshot(s.id).map((e) => e.payload) as any[];
  const resultIds = events.filter((e) => e.type === "tool.result").map((e) => e.callId);
  const callIds = events.filter((e) => e.type === "tool.call").map((e) => e.callId);
  expect(callIds).toHaveLength(2);
  expect(callIds.every((id) => resultIds.includes(id))).toBe(true);
});

test("an ungated prefix and a gated call from the same turn: the prefix runs, the gated call waits, the rest does not run", async () => {
  const s = newSession();
  const executed: string[] = [];
  const calls = ["france", "germany", "japan"].map((country) => ({ name: "lookup", input: { country } }));
  await runWithMockModel(s.id, scriptedModel([{ calls }]), [lookupTool(executed, "egress")], {
    permission: async (_sid, call) => ({ allowed: (call.args as any).country !== "germany" }),
  });

  expect(getSession(s.id)!.status).toBe("WAITING_FOR_CONFIRMATION");
  expect(executed).toEqual(["france"]);

  const events = getSnapshot(s.id).map((e) => e.payload) as any[];
  const approvals = events.filter((e) => e.type === "approval.requested");
  const resultIds = new Set(events.filter((e) => e.type === "tool.result").map((e) => e.callId));
  expect(approvals).toHaveLength(1);
  expect(resultIds.has(approvals[0].callId)).toBe(false);
});

test("an empty turn is retried instead of ending the run silently", async () => {
  const s = newSession();
  await runWithMockModel(s.id, scriptedModel([{ text: "" }, { text: "here is the answer" }]), []);
  expect(getSession(s.id)!.status).toBe("FINISHED");
  expect(getSnapshot(s.id).some((e) => e.payload.type === "assistant.message" && e.payload.text === "here is the answer")).toBe(true);
});

test("a model that keeps returning nothing fails the run with a message", async () => {
  const s = newSession();
  await runWithMockModel(s.id, scriptedModel([{ text: "" }, { text: "" }, { text: "" }]), []);
  expect(getSession(s.id)!.status).toBe("ERROR");
  expect(getSnapshot(s.id).some((e) => e.payload.type === "error" && e.payload.message === "Model returned an empty response")).toBe(true);
});
