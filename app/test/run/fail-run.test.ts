// failRun flips the status to ERROR even when recording the error event fails.
import { expect, test } from "bun:test";
import { mockSrcModule } from "../helpers/mockModule.ts";

await mockSrcModule<typeof import("../../src/db/events.ts")>("db/events.ts", (real) => ({
  appendEvent: ((sessionId: string, payload: { type: string }) => {
    if (payload.type === "error") throw new Error("disk full");
    return real.appendEvent(sessionId, payload as never);
  }) as typeof real.appendEvent,
}));

const { getSession, setStatus } = await import("../../src/db/sessions.ts");
const { failRun } = await import("../../src/run/failRun.ts");
const { makeSession } = await import("../helpers/fixtures.ts");

test("status becomes ERROR although the error event could not be written", () => {
  const s = makeSession();
  setStatus(s.id, "RUNNING");
  failRun(s.id, "boom");
  expect(getSession(s.id)!.status).toBe("ERROR");
});
