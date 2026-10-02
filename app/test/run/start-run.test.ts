// startRun records a failure instead of leaving the session RUNNING when the model can't be resolved.
import { expect, test } from "bun:test";

const { createSession, getSession } = await import("../../src/db/sessions.ts");
const { appendEvent, getSnapshot } = await import("../../src/db/events.ts");
const { startRun } = await import("../../src/run/startRun.ts");
const { isRunning } = await import("../../src/run/abort.ts");

test("an unresolvable provider ends the session in ERROR with an error event", async () => {
  const s = createSession({ provider: "no-such-provider", model: "test-model" });
  appendEvent(s.id, { type: "user.message", text: "hello" });

  await startRun(s.id, { tools: [] });

  expect(getSession(s.id)!.status).toBe("ERROR");
  const errors = getSnapshot(s.id).filter((e) => e.payload.type === "error");
  expect(errors).toHaveLength(1);
  expect(JSON.stringify(errors[0]!.payload)).toContain("Unknown provider");
  expect(isRunning(s.id)).toBe(false);
});

test("an unknown session still throws and leaves no run registered", async () => {
  await expect(startRun("no-such-session", { tools: [] })).rejects.toThrow(/Unknown session/);
  expect(isRunning("no-such-session")).toBe(false);
});
