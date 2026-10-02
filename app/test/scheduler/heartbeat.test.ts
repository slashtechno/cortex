// Per-session heartbeat (replaces the old single global HEARTBEAT.md
// mechanism — see scheduler/heartbeat.ts). Pins the two correctness
// properties the advisor flagged: a beat must never fire into a paused
// session, and set_heartbeat is reachable by the agent, not just a human.
import { expect, test } from "bun:test";

const { createSession, getSession, setStatus } = await import("../src/db/sessions.ts");
const { setHeartbeat, listHeartbeatDueSessions, markHeartbeatFired } = await import("../src/db/heartbeat.ts");
const { builtinTools } = await import("../src/tools/index.ts");
const { runWithSession } = await import("../src/run/context.ts");
const { fireOneHeartbeat } = await import("../src/scheduler/heartbeat.ts");
const { getSnapshot } = await import("../src/db/events.ts");

test("set_heartbeat enables/disables and stores the interval", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  const setHeartbeatTool = builtinTools().find((t) => t.name === "set_heartbeat")!;
  expect(setHeartbeatTool.trust).toBe("sandboxed");

  const result = (await runWithSession(session.id, () =>
    setHeartbeatTool.execute({ enabled: true, intervalMinutes: 5 })
  )) as { heartbeatEnabled: boolean; intervalMinutes: number };
  expect(result).toEqual({ heartbeatEnabled: true, intervalMinutes: 5 });
  expect(getSession(session.id)?.heartbeatEnabled).toBe(true);
});

test("listHeartbeatDueSessions only returns enabled sessions whose interval elapsed", () => {
  const never = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  setHeartbeat(never.id, { enabled: true, intervalMinutes: 30 });
  const due = listHeartbeatDueSessions();
  expect(due.map((s) => s.id)).toContain(never.id); // never fired yet -> due immediately

  const notYetDue = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  setHeartbeat(notYetDue.id, { enabled: true, intervalMinutes: 30 });
  markHeartbeatFired(notYetDue.id, new Date()); // just fired -> not due again for 30 minutes
  const dueAfter = listHeartbeatDueSessions();
  expect(dueAfter.map((s) => s.id)).not.toContain(notYetDue.id);
});

test("fireOneHeartbeat skips a RUNNING session instead of yanking it out from under itself", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  setHeartbeat(session.id, { enabled: true, intervalMinutes: 30 });
  setStatus(session.id, "RUNNING");

  await fireOneHeartbeat(session.id, { tools: [] });

  // No "[heartbeat] Continue..." user.message should have been injected —
  // the interrupt-race class this guard exists to prevent.
  const events = getSnapshot(session.id);
  expect(events.some((e) => e.payload.type === "user.message")).toBe(false);
  expect(getSession(session.id)?.status).toBe("RUNNING");
});

test("fireOneHeartbeat skips a WAITING_FOR_CONFIRMATION session", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  setHeartbeat(session.id, { enabled: true, intervalMinutes: 30 });
  setStatus(session.id, "WAITING_FOR_CONFIRMATION");

  await fireOneHeartbeat(session.id, { tools: [] });

  const events = getSnapshot(session.id);
  expect(events.some((e) => e.payload.type === "user.message")).toBe(false);
});
