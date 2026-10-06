// A job's tool allowlist: copied onto each run's session and enforced in continueRun, so no run or resume regains tools.
import { expect, test } from "bun:test";
import { z } from "zod";
import { useConfigOverride } from "../helpers/config.ts";
import { makeSession, trackJob, waitForStatus } from "../helpers/fixtures.ts";
import { mockSrcModule } from "../helpers/mockModule.ts";
import { scriptedModel } from "../helpers/mockModel.ts";

const call = (name: string) => ({ calls: [{ name, input: {} }] });
await mockSrcModule(
  "models/registry.ts",
  () => ({ resolveModel: async () => ({ model: scriptedModel([call("sensitive"), { text: "done" }]), kind: "openai-compatible" }) }) as any
);
useConfigOverride("agent", { auto_continue: "never" });

const { createApprovedJob, proposeJob, getJob } = await import("../../src/scheduler/jobs.ts");
const { triggerJob } = await import("../../src/scheduler/tick.ts");
const { getSessionAllowedTools, createSession } = await import("../../src/db/sessions.ts");
const { startRun } = await import("../../src/run/startRun.ts");
const { appendEvent, getSnapshot } = await import("../../src/db/events.ts");

const executed: string[] = [];
const tool = (name: string) => ({
  name,
  description: name,
  inputSchema: z.object({}),
  trust: "sandboxed" as const,
  execute: async () => (executed.push(name), { ok: true }),
});
const ALL = [tool("harmless"), tool("sensitive")];

test("a run whose session allows only 'harmless' cannot call 'sensitive'", async () => {
  executed.length = 0;
  const s = createSession({ provider: "p", model: "m", allowedTools: ["harmless"] });
  appendEvent(s.id, { type: "user.message", text: "go" });
  await startRun(s.id, { tools: ALL });
  expect(executed).toEqual([]);
  const result = getSnapshot(s.id).find((e) => e.payload.type === "tool.result");
  expect(result?.payload).toMatchObject({ isError: true });
});

test("a session with no allowlist keeps every tool", async () => {
  executed.length = 0;
  const s = createSession({ provider: "p", model: "m" });
  appendEvent(s.id, { type: "user.message", text: "go" });
  await startRun(s.id, { tools: ALL });
  expect(executed).toEqual(["sensitive"]);
});

test("a triggered job copies its allowlist onto the session, even a run-once job that deletes itself first", async () => {
  executed.length = 0;
  const recurring = trackJob(createApprovedJob({ name: "limited", cron: "0 8 * * *", goal: "go", allowedTools: ["harmless"] }));
  const sid = await triggerJob(recurring.id, { tools: ALL });
  expect(getSessionAllowedTools(sid)).toEqual(["harmless"]);
  await waitForStatus(sid, ["FINISHED", "ERROR"]);

  const once = trackJob(createApprovedJob({ name: "limited-once", cron: "0 8 * * *", goal: "go", runOnce: true, allowedTools: ["harmless"] }));
  const onceSid = await triggerJob(once.id, { tools: ALL });
  expect(getJob(once.id)).toBeNull();
  expect(getSessionAllowedTools(onceSid)).toEqual(["harmless"]);
  await waitForStatus(onceSid, ["FINISHED", "ERROR"]);
  expect(executed).toEqual([]);
});

test("a proposal carries its allowlist, and none means every tool", () => {
  const limited = trackJob(proposeJob({ name: "p-limited", cron: "0 8 * * *", goal: "g", allowedTools: ["a", "b"] }));
  expect(getJob(limited.id)!.allowedTools).toEqual(["a", "b"]);
  const open = trackJob(proposeJob({ name: "p-open", cron: "0 8 * * *", goal: "g" }));
  expect(getJob(open.id)!.allowedTools).toBeNull();
});

test("makeSession-created sessions are unrestricted", () => {
  expect(getSessionAllowedTools(makeSession().id)).toBeNull();
});
