// Per-session heartbeat: a beat never fires into a paused session, and set_heartbeat is an agent tool.
import { expect, test } from "bun:test";
import { findTool, makeSession } from "../helpers/fixtures.ts";

const { getSession, setStatus } = await import("../../src/db/sessions.ts");
const { setHeartbeat, listHeartbeatDueSessions, markHeartbeatFired } = await import("../../src/db/heartbeat.ts");
const { builtinTools } = await import("../../src/tools/index.ts");
const { runWithSession } = await import("../../src/run/context.ts");
const { fireOneHeartbeat } = await import("../../src/scheduler/heartbeat.ts");
const { getSnapshot } = await import("../../src/db/events.ts");

test("set_heartbeat enables/disables and stores the interval", async () => {
  const session = makeSession();
  const setHeartbeatTool = findTool(builtinTools(), "set_heartbeat");

  const result = (await runWithSession(session.id, () =>
    setHeartbeatTool.execute({ enabled: true, intervalMinutes: 5 })
  )) as { heartbeatEnabled: boolean; intervalMinutes: number };
  expect(result).toEqual({ heartbeatEnabled: true, intervalMinutes: 5 });
  expect(getSession(session.id)?.heartbeatEnabled).toBe(true);
});

test("listHeartbeatDueSessions only returns enabled sessions whose interval elapsed", () => {
  const never = makeSession();
  setHeartbeat(never.id, { enabled: true, intervalMinutes: 30 });
  const due = listHeartbeatDueSessions();
  expect(due.map((s) => s.id)).toContain(never.id); // never fired yet -> due immediately

  const notYetDue = makeSession();
  setHeartbeat(notYetDue.id, { enabled: true, intervalMinutes: 30 });
  markHeartbeatFired(notYetDue.id, new Date()); // just fired -> not due again for 30 minutes
  const dueAfter = listHeartbeatDueSessions();
  expect(dueAfter.map((s) => s.id)).not.toContain(notYetDue.id);
});

test("recordHeartbeatOutcome counts failed runs, resets on success, and turns the heartbeat off at the limit", async () => {
  const { recordHeartbeatOutcome } = await import("../../src/scheduler/heartbeat.ts");
  const { MAX_CONSECUTIVE_FAILURES } = await import("../../src/scheduler/outcome.ts");
  const { appendEvent } = await import("../../src/db/events.ts");
  const { db } = await import("../../src/db/client.ts");
  const failures = (id: string) =>
    db.query<{ n: number }, [string]>("SELECT heartbeat_failures AS n FROM sessions WHERE id = ?").get(id)!.n;
  const session = makeSession();
  setHeartbeat(session.id, { enabled: true, intervalMinutes: 30 });

  appendEvent(session.id, { type: "error", message: "boom", retryable: false } as any);
  setStatus(session.id, "ERROR");
  recordHeartbeatOutcome(session.id);
  expect(failures(session.id)).toBe(1);
  expect(getSession(session.id)?.heartbeatEnabled).toBe(true);

  setStatus(session.id, "FINISHED");
  recordHeartbeatOutcome(session.id);
  expect(failures(session.id)).toBe(0);

  setStatus(session.id, "ERROR");
  for (let i = 0; i < MAX_CONSECUTIVE_FAILURES; i++) recordHeartbeatOutcome(session.id);
  expect(getSession(session.id)?.heartbeatEnabled).toBe(false);
});

test("fireOneHeartbeat skips a RUNNING session instead of yanking it out from under itself", async () => {
  const session = makeSession();
  setHeartbeat(session.id, { enabled: true, intervalMinutes: 30 });
  setStatus(session.id, "RUNNING");

  await fireOneHeartbeat(session.id, { tools: [] });

  // No heartbeat message may be injected into a running session.
  const events = getSnapshot(session.id);
  expect(events.some((e) => e.payload.type === "user.message")).toBe(false);
  expect(getSession(session.id)?.status).toBe("RUNNING");
});

test("fireOneHeartbeat skips a WAITING_FOR_CONFIRMATION session", async () => {
  const session = makeSession();
  setHeartbeat(session.id, { enabled: true, intervalMinutes: 30 });
  setStatus(session.id, "WAITING_FOR_CONFIRMATION");

  await fireOneHeartbeat(session.id, { tools: [] });

  const events = getSnapshot(session.id);
  expect(events.some((e) => e.payload.type === "user.message")).toBe(false);
});
