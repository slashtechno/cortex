// What a job's finished run does next: reset or grow its failure count, back off, deactivate, and notify.
import { expect, test } from "bun:test";
import { makeSession, trackJob } from "../helpers/fixtures.ts";
import { mockSrcModule } from "../helpers/mockModule.ts";

const notices: { title: string; message: string }[] = [];
await mockSrcModule<typeof import("../../src/notifications/notify.ts")>("notifications/notify.ts", () => ({
  notify: async (n) => void notices.push(n),
}));

const { createApprovedJob, getJob, markRun } = await import("../../src/scheduler/jobs.ts");
const { recordJobOutcome, MAX_CONSECUTIVE_FAILURES } = await import("../../src/scheduler/tick.ts");
const { setStatus } = await import("../../src/db/sessions.ts");
const { appendEvent } = await import("../../src/db/events.ts");

// A yearly cron keeps the job's own next slot far beyond any retry delay.
const makeJob = (name: string) => trackJob(createApprovedJob({ name, cron: "0 0 1 1 *", goal: "goal" }));

// Starting a run advances the job to its own next slot (tick.ts's runJob calls markRun first); the outcome follows.
function endRun(jobId: string, outcome: "FINISHED" | { error: string; retryable: boolean }) {
  markRun(jobId);
  const s = makeSession({ jobId });
  if (outcome === "FINISHED") setStatus(s.id, "FINISHED");
  else {
    appendEvent(s.id, { type: "error", message: outcome.error, retryable: outcome.retryable });
    setStatus(s.id, "ERROR");
  }
  recordJobOutcome(getJob(jobId)!, s.id);
}

const minutesUntilNextRun = (jobId: string) => Math.round((new Date(getJob(jobId)!.nextRunAt!).getTime() - Date.now()) / 60_000);

test("retries back off 5, 15, then 30 minutes and stay at 30", () => {
  const job = makeJob("ladder");
  const delays: number[] = [];
  for (let i = 0; i < 5; i++) {
    endRun(job.id, { error: "network blip", retryable: true });
    delays.push(minutesUntilNextRun(job.id));
  }
  expect(delays).toEqual([5, 15, 30, 30, 30]);
  expect(getJob(job.id)!.consecutiveFailures).toBe(5);
});

test("a finished run resets the count, so the ladder starts over", () => {
  const job = makeJob("reset");
  endRun(job.id, { error: "blip", retryable: true });
  endRun(job.id, { error: "blip", retryable: true });
  endRun(job.id, "FINISHED");
  expect(getJob(job.id)!.consecutiveFailures).toBe(0);
  endRun(job.id, { error: "blip", retryable: true });
  expect(minutesUntilNextRun(job.id)).toBe(5);
});

test("a retryable failure is retried quietly; a permanent one notifies at once", () => {
  const job = makeJob("notify-split");
  notices.length = 0;
  endRun(job.id, { error: "provider 503", retryable: true });
  expect(notices).toHaveLength(0);
  endRun(job.id, { error: "model returned an empty response", retryable: false });
  expect(notices).toHaveLength(1);
  expect(notices[0]!.message).toContain("notify-split");
  expect(notices[0]!.message).toContain("model returned an empty response");
});

test("the job is deactivated, with a notice, after too many failures in a row", () => {
  const job = makeJob("doomed");
  notices.length = 0;
  for (let i = 0; i < MAX_CONSECUTIVE_FAILURES; i++) endRun(job.id, { error: "still broken", retryable: false });
  expect(getJob(job.id)!.status).toBe("deactivated");
  expect(notices.at(-1)!.title).toBe("Scheduled task deactivated");
});

test("reactivating a deactivated job starts its failure count fresh", async () => {
  const job = makeJob("second-chance");
  for (let i = 0; i < MAX_CONSECUTIVE_FAILURES; i++) endRun(job.id, { error: "broken", retryable: false });
  const { reactivateJob } = await import("../../src/scheduler/jobs.ts");
  expect(reactivateJob(job.id).consecutiveFailures).toBe(0);
});
