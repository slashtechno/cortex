// decideApproval: a double approval runs the tool once, and the approved tool is stoppable.
import { expect, test } from "bun:test";
import { z } from "zod";

const { createSession, getSession, setStatus } = await import("../../src/db/sessions.ts");
const { appendEvent, getSnapshot } = await import("../../src/db/events.ts");
const { decideApproval } = await import("../../src/run/resume.ts");
const { requestStop } = await import("../../src/run/abort.ts");
const { currentAbortSignal } = await import("../../src/run/context.ts");

// The unknown provider makes the follow-up run fail fast instead of calling a model.
function pausedSession() {
  const s = createSession({ provider: "no-such-provider", model: "test-model" });
  appendEvent(s.id, { type: "user.message", text: "go" });
  appendEvent(s.id, { type: "tool.call", callId: "c1", toolName: "slow", args: {}, trust: "egress" });
  appendEvent(s.id, { type: "approval.requested", callId: "c1", toolName: "slow", args: {}, reason: "check" });
  setStatus(s.id, "WAITING_FOR_CONFIRMATION");
  return s;
}

function slowTool(onRun: (signal: AbortSignal | undefined) => Promise<void>) {
  let runs = 0;
  return {
    get runs() {
      return runs;
    },
    def: {
      name: "slow",
      description: "slow tool",
      inputSchema: z.object({}),
      trust: "egress" as const,
      execute: async () => {
        runs++;
        await onRun(currentAbortSignal());
        return { ok: true };
      },
    },
  };
}

test("two concurrent approvals of the same call run the tool once", async () => {
  const s = pausedSession();
  const tool = slowTool(() => Bun.sleep(100));
  const results = await Promise.allSettled([
    decideApproval(s.id, { callId: "c1", approved: true }, { tools: [tool.def] }),
    decideApproval(s.id, { callId: "c1", approved: true }, { tools: [tool.def] }),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
  expect(tool.runs).toBe(1);
  expect(getSnapshot(s.id).filter((e) => e.payload.type === "approval.decided")).toHaveLength(1);
});

test("a decision for an already-decided call is rejected", async () => {
  const s = pausedSession();
  appendEvent(s.id, { type: "approval.decided", callId: "c1", approved: false });
  const tool = slowTool(async () => {});
  await expect(decideApproval(s.id, { callId: "c1", approved: true }, { tools: [tool.def] })).rejects.toThrow(
    /already decided/
  );
  expect(tool.runs).toBe(0);
});

test("Stop reaches the approved tool while it runs", async () => {
  const s = pausedSession();
  let stopAccepted = false;
  let signalAborted = false;
  const tool = slowTool(async (signal) => {
    stopAccepted = requestStop(s.id);
    signalAborted = signal?.aborted === true;
  });
  await decideApproval(s.id, { callId: "c1", approved: true }, { tools: [tool.def] });
  expect(stopAccepted).toBe(true);
  expect(signalAborted).toBe(true);
  expect(getSession(s.id)!.status).toBe("ERROR");
});
