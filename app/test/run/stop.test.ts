// POST /sessions/:id/stop aborts a live run, which ends in ERROR; with no live run it reports stopped:false.
import { afterAll, expect, test } from "bun:test";
import { makeSession, waitForStatus } from "../helpers/fixtures.ts";
import { mockSrcModule } from "../helpers/mockModule.ts";
import { MOCK_MODEL, MOCK_PROVIDER, stallingModel } from "../helpers/mockModel.ts";
import { startAuthedServer } from "../helpers/routeServer.ts";

await mockSrcModule("models/registry.ts", () => ({ resolveModel: async () => ({ model: stallingModel(), kind: "openai-compatible" }) }) as any);

const { appendEvent } = await import("../../src/db/events.ts");
const { getSession } = await import("../../src/db/sessions.ts");
const { startRun } = await import("../../src/run/startRun.ts");
const { isRunning } = await import("../../src/run/abort.ts");

const ctx = await startAuthedServer();
afterAll(() => ctx.stop());

test("stop aborts a run that is mid-stream", async () => {
  const s = makeSession({ provider: MOCK_PROVIDER, model: MOCK_MODEL });
  appendEvent(s.id, { type: "user.message", text: "write a long essay" });
  const run = startRun(s.id, { tools: [] });
  await waitForStatus(s.id, ["RUNNING"]);
  expect(isRunning(s.id)).toBe(true);

  const res = await ctx.json(`/sessions/${s.id}/stop`, "POST", {});
  expect(await res.json()).toEqual({ stopped: true });

  await run;
  expect(getSession(s.id)!.status).toBe("ERROR");
  expect(isRunning(s.id)).toBe(false);
});

test("stop on a session with no live run reports stopped: false", async () => {
  const s = makeSession();
  const res = await ctx.json(`/sessions/${s.id}/stop`, "POST", {});
  expect(await res.json()).toEqual({ stopped: false });
  expect(getSession(s.id)!.status).toBe("IDLE");
});
