// Boot recovery: a RUNNING session with no live process becomes ERROR and is never resumed.
import { expect, test } from "bun:test";
import { makeSession, seedPendingApproval } from "../helpers/fixtures.ts";

const { reconcileOrphanedRuns } = await import("../../src/run/recovery.ts");
const { getSession, setStatus } = await import("../../src/db/sessions.ts");
const { appendEvent, getSnapshot } = await import("../../src/db/events.ts");
const { buildMessages } = await import("../../src/run/messages.ts");

test("a RUNNING session becomes ERROR with a session.interrupted event", () => {
  const s = makeSession();
  setStatus(s.id, "RUNNING");

  const { reconciled } = reconcileOrphanedRuns();

  expect(reconciled).toContain(s.id);
  expect(getSession(s.id)!.status).toBe("ERROR");
  expect(getSnapshot(s.id).some((e) => e.payload.type === "session.interrupted")).toBe(true);
});

test("IDLE, FINISHED and WAITING_FOR_CONFIRMATION sessions are left alone", () => {
  const idle = makeSession();
  const finished = makeSession();
  setStatus(finished.id, "FINISHED");
  const waiting = seedPendingApproval({ callId: "recovery-wait", toolName: "send_email" });

  const { reconciled } = reconcileOrphanedRuns();

  for (const s of [idle, finished, waiting]) expect(reconciled).not.toContain(s.id);
  expect(getSession(idle.id)!.status).toBe("IDLE");
  expect(getSession(finished.id)!.status).toBe("FINISHED");
  expect(getSession(waiting.id)!.status).toBe("WAITING_FOR_CONFIRMATION");
});

test("a call the crash left without a result is closed with an interrupted error result", async () => {
  const s = makeSession();
  appendEvent(s.id, { type: "user.message", text: "go" });
  appendEvent(s.id, { type: "tool.call", callId: "open-1", toolName: "workspace_exec", args: {}, trust: "sandboxed" });
  appendEvent(s.id, { type: "tool.call", callId: "done-1", toolName: "workspace_exec", args: {}, trust: "sandboxed" });
  appendEvent(s.id, { type: "tool.result", callId: "done-1", result: "ok", isError: false });
  setStatus(s.id, "RUNNING");

  reconcileOrphanedRuns();

  const results = getSnapshot(s.id).filter((e) => e.payload.type === "tool.result");
  expect(results).toHaveLength(2);
  expect(results.at(-1)!.payload).toMatchObject({ callId: "open-1", isError: true });
  const tools = (await buildMessages(s.id, s.provider, s.model, { checkBudget: false })).filter((m) => m.role === "tool");
  expect(tools).toHaveLength(2);
});

test("a late real result for an already-closed call is not replayed twice", async () => {
  const s = makeSession();
  appendEvent(s.id, { type: "user.message", text: "go" });
  appendEvent(s.id, { type: "tool.call", callId: "c1", toolName: "workspace_exec", args: {}, trust: "sandboxed" });
  appendEvent(s.id, { type: "tool.result", callId: "c1", result: { error: "interrupted" }, isError: true });
  appendEvent(s.id, { type: "tool.result", callId: "c1", result: "late", isError: false });

  const tools = (await buildMessages(s.id, s.provider, s.model, { checkBudget: false })).filter((m) => m.role === "tool");
  expect(tools).toHaveLength(1);
});
