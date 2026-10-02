// failRun flips the status to ERROR even when recording the error event fails.
import { afterAll, expect, mock, test } from "bun:test";

const realEvents = await import("../../src/db/events.ts");
// mock.restore() does not undo mock.module, so the real exports are re-registered afterwards.
const originalEvents = { ...realEvents };
// Captured first: the namespace object is overwritten by mock.module, so calling through it would recurse.
const realAppend = realEvents.appendEvent;
mock.module("../../src/db/events.ts", () => ({
  ...realEvents,
  appendEvent: (sessionId: string, payload: { type: string }) => {
    if (payload.type === "error") throw new Error("disk full");
    return realAppend(sessionId, payload as never);
  },
}));
afterAll(() => {
  mock.module("../../src/db/events.ts", () => originalEvents);
  mock.restore();
});

const { createSession, getSession, setStatus } = await import("../../src/db/sessions.ts");
const { failRun } = await import("../../src/run/failRun.ts");

test("status becomes ERROR although the error event could not be written", () => {
  const s = createSession({ provider: "p", model: "m" });
  setStatus(s.id, "RUNNING");
  failRun(s.id, "boom");
  expect(getSession(s.id)!.status).toBe("ERROR");
});
