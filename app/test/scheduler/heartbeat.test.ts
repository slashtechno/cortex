// Per-session heartbeat: a beat never fires into a paused session, and set_heartbeat is an agent tool.
import { afterAll, expect, test } from "bun:test";
import { findTool, makeSession } from "../helpers/fixtures.ts";

const { getSession, setStatus } = await import("../../src/db/sessions.ts");
const { setHeartbeat, markHeartbeatFired } = await import("../../src/db/heartbeat.ts");
const { builtinTools } = await import("../../src/tools/index.ts");
const { runWithSession } = await import("../../src/run/context.ts");
const { fireOneHeartbeat } = await import("../../src/scheduler/heartbeat.ts");
const { getSnapshot } = await import("../../src/db/events.ts");
const { listDueJobs, listJobs } = await import("../../src/scheduler/jobs.ts");
const { db } = await import("../../src/db/client.ts");

// An enabled heartbeat is due in every later file's scheduler tick, so none may outlive this one.
afterAll(() => void db.query("DELETE FROM jobs WHERE target_session_id IS NOT NULL").run());

const dueSessionIds = () => listDueJobs().flatMap((j) => (j.targetSessionId ? [j.targetSessionId] : []));

test("set_heartbeat enables/disables and stores the interval", async () => {
  const session = makeSession();
  const setHeartbeatTool = findTool(builtinTools(), "set_heartbeat");

  const result = (await runWithSession(session.id, () =>
    setHeartbeatTool.execute({ enabled: true, intervalMinutes: 5 })
  )) as { heartbeatEnabled: boolean; intervalMinutes: number };
  expect(result).toEqual({ heartbeatEnabled: true, intervalMinutes: 5 });
  expect(getSession(session.id)?.heartbeatEnabled).toBe(true);
});

test("a heartbeat is due only while enabled and once its interval elapsed enabled sessions whose interval elapsed", () => {
  const never = makeSession();
  setHeartbeat(never.id, { enabled: true, intervalMinutes: 30 });
  expect(dueSessionIds()).toContain(never.id); // never fired yet -> due immediately

  const notYetDue = makeSession();
  setHeartbeat(notYetDue.id, { enabled: true, intervalMinutes: 30 });
  markHeartbeatFired(notYetDue.id, new Date()); // just fired -> not due again for 30 minutes
  expect(dueSessionIds()).not.toContain(notYetDue.id);

  setHeartbeat(never.id, { enabled: false });
  expect(dueSessionIds()).not.toContain(never.id);
  expect(listJobs().some((j) => j.targetSessionId)).toBe(false); // heartbeats are not on the Schedule page
});

test("recordHeartbeatOutcome counts failed runs, resets on success, and turns the heartbeat off at the limit", async () => {
  const { recordHeartbeatOutcome } = await import("../../src/scheduler/heartbeat.ts");
  const { MAX_CONSECUTIVE_FAILURES } = await import("../../src/scheduler/outcome.ts");
  const { appendEvent } = await import("../../src/db/events.ts");
  const failures = (id: string) =>
    db.query<{ n: number }, [string]>("SELECT consecutive_failures AS n FROM jobs WHERE target_session_id = ?").get(id)!.n;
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

test("deleting a session removes its heartbeat", async () => {
  const { deleteSession } = await import("../../src/sessions/lifecycle.ts");
  const session = makeSession();
  setHeartbeat(session.id, { enabled: true, intervalMinutes: 5 });
  await deleteSession(session.id);
  expect(dueSessionIds()).not.toContain(session.id);
  expect(db.query("SELECT 1 FROM jobs WHERE target_session_id = ?").get(session.id)).toBeNull();
});
