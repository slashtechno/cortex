// Boot recovery: a RUNNING session with no live process becomes ERROR and is never resumed.
import { expect, test } from "bun:test";
import { makeSession, seedPendingApproval } from "../helpers/fixtures.ts";

const { reconcileOrphanedRuns } = await import("../../src/run/recovery.ts");
const { getSession, setStatus } = await import("../../src/db/sessions.ts");
const { getSnapshot } = await import("../../src/db/events.ts");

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
