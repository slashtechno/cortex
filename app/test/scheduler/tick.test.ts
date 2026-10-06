// The scheduler tick: due jobs and run-now go through startRun tagged "scheduled", with a scripted model.
// A real-provider run is in live/scheduler-run.test.ts.
import { expect, test } from "bun:test";
import { useConfigOverride } from "../helpers/config.ts";
import { makeSession, trackJob, waitForStatus } from "../helpers/fixtures.ts";
import { mockSrcModule } from "../helpers/mockModule.ts";
import { scriptedModel } from "../helpers/mockModel.ts";

await mockSrcModule(
  "models/registry.ts",
  () => ({ resolveModel: async () => ({ model: scriptedModel([{ text: "done" }]), kind: "openai-compatible" }) }) as any
);
useConfigOverride("agent", { auto_continue: "never" });

const { proposeJob, createApprovedJob, listDueJobs, getJob, markRun } = await import("../../src/scheduler/jobs.ts");
const { runDueJobs, triggerJob, recordJobOutcome } = await import("../../src/scheduler/tick.ts");
const { listSessions, getSession, setStatus } = await import("../../src/db/sessions.ts");
const { appendEvent } = await import("../../src/db/events.ts");
const { db } = await import("../../src/db/client.ts");

test("a due job runs through startRun tagged 'scheduled' and advances next_run_at", async () => {
  const job = trackJob(createApprovedJob({ name: "morning-news", cron: "0 8 * * *", goal: "Reply with exactly: scheduler works" }));
  expect(new Date(job.nextRunAt!).getTime()).toBeGreaterThan(Date.now());
  expect(listDueJobs().some((j) => j.id === job.id)).toBe(false);

  db.query("UPDATE jobs SET next_run_at = ? WHERE id = ?").run(new Date(Date.now() - 60_000).toISOString(), job.id);
  expect(listDueJobs().some((j) => j.id === job.id)).toBe(true);

  expect(await runDueJobs({ tools: [] })).toContain(job.id);

  const afterRun = getJob(job.id)!;
  expect(afterRun.lastRunAt).not.toBeNull();
  expect(new Date(afterRun.nextRunAt!).getTime()).toBeGreaterThan(Date.now());
  const scheduled = listSessions().find((s) => s.trigger === "scheduled" && s.title === job.name);
  expect(scheduled?.status).toBe("FINISHED");
});

test("a due heartbeat fires into its own session through the same tick and advances by its interval", async () => {
  const { setHeartbeat } = await import("../../src/db/heartbeat.ts");
  const { getSnapshot } = await import("../../src/db/events.ts");
  const session = makeSession();
  setHeartbeat(session.id, { enabled: true, intervalMinutes: 30 });

  await runDueJobs({ tools: [] });

  const beats = getSnapshot(session.id).filter((e) => e.payload.type === "user.message" && e.payload.source === "heartbeat");
  expect(beats).toHaveLength(1);
  expect(getSession(session.id)?.status).toBe("FINISHED");
  const next = new Date(db.query<{ n: string }, [string]>("SELECT next_run_at AS n FROM jobs WHERE target_session_id = ?").get(session.id)!.n);
  expect(next.getTime()).toBeGreaterThan(Date.now() + 29 * 60_000);
  db.query("DELETE FROM jobs WHERE target_session_id = ?").run(session.id);
});

test("triggerJob runs an approved job immediately, without blocking on the run", async () => {
  const job = trackJob(createApprovedJob({ name: "run-now-job", cron: "0 8 * * *", goal: "go" }));
  expect(listDueJobs().some((j) => j.id === job.id)).toBe(false);

  const sessionId = await triggerJob(job.id, { tools: [] });

  expect(getJob(job.id)!.lastRunAt).not.toBeNull();
  await waitForStatus(sessionId, ["FINISHED"]);
  expect(getSession(sessionId)?.trigger).toBe("scheduled");
});

test("triggerJob throws for an unknown job id", async () => {
  await expect(triggerJob("does-not-exist", { tools: [] })).rejects.toThrow(/Unknown job/);
});

test("triggerJob refuses a job still awaiting review", async () => {
  const job = trackJob(proposeJob({ name: "still-pending", cron: "0 8 * * *", goal: "goal" }));
  await expect(triggerJob(job.id, { tools: [] })).rejects.toThrow(/not approved/);
});

test("a run_once job deletes itself instead of advancing next_run_at", async () => {
  const job = trackJob(createApprovedJob({ name: "one-shot", cron: "0 8 * * *", goal: "go", runOnce: true }));
  expect(job.runOnce).toBe(true);

  const sessionId = await triggerJob(job.id, { tools: [] });

  expect(getJob(job.id)).toBeNull();
  await waitForStatus(sessionId, ["FINISHED"]);
});

test("recordJobOutcome reschedules a recurring job sooner only on a retryable ERROR", () => {
  const job = trackJob(createApprovedJob({ name: "transient-failure-job", cron: "0 8 * * *", goal: "goal" }));
  const originalNextRunAt = getJob(job.id)!.nextRunAt!;

  const s = makeSession();
  setStatus(s.id, "ERROR");
  appendEvent(s.id, { type: "error", message: "network blip", retryable: true });

  recordJobOutcome(job, s.id);
  expect(new Date(getJob(job.id)!.nextRunAt!).getTime()).toBeLessThan(new Date(originalNextRunAt).getTime());
  expect(getJob(job.id)!.retryPending).toBe(true);

  markRun(job.id);
  expect(getJob(job.id)!.retryPending).toBe(false); // the retry attempt (this run) consumed the flag
});

test("recordJobOutcome leaves next_run_at untouched for a non-retryable ERROR", () => {
  const job = trackJob(createApprovedJob({ name: "non-retryable-failure-job", cron: "0 8 * * *", goal: "goal" }));
  const originalNextRunAt = getJob(job.id)!.nextRunAt!;

  const s = makeSession();
  setStatus(s.id, "ERROR");
  appendEvent(s.id, { type: "error", message: "bad prompt", retryable: false });

  recordJobOutcome(job, s.id);
  expect(getJob(job.id)!.nextRunAt).toBe(originalNextRunAt);
});

test("recordJobOutcome never touches a one-shot job — it already deleted itself", () => {
  const job = trackJob(createApprovedJob({ name: "one-shot-job", cron: "0 8 * * *", goal: "goal", runOnce: true }));

  const s = makeSession();
  setStatus(s.id, "ERROR");
  appendEvent(s.id, { type: "error", message: "network blip", retryable: true });

  expect(() => recordJobOutcome(job, s.id)).not.toThrow();
});
