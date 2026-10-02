// Live: creates a real "scheduled" run through startRun(), which calls the
// real model (Ollama Cloud) — same as chat/heartbeat, one run shape. Shared
// DB/auth/vault fixture (see app/test/setup.ts).
import { expect, test } from "bun:test";

const {
  proposeJob,
  createApprovedJob,
  listJobs,
  listDueJobs,
  getJob,
  updateJob,
  approveJob,
  rejectProposedJob,
  deactivateJob,
  reactivateJob,
  deleteDeactivatedJob,
  deleteJob,
  rescheduleSooner,
  markRun,
} = await import("../src/scheduler/jobs.ts");
const { runDueJobs, triggerJob, retryLaterIfTransientFailure } = await import("../src/scheduler/tick.ts");
const { listSessions, createSession, setStatus } = await import("../src/db/sessions.ts");
const { appendEvent } = await import("../src/db/events.ts");
const { db } = await import("../src/db/client.ts");

test(
  "a due job runs through the same startRun() chat/scheduler/heartbeat share, tagged 'scheduled'",
  async () => {
    const job = createApprovedJob({ name: "morning-news", cron: "0 8 * * *", goal: "Reply with exactly: scheduler works" });
    expect(new Date(job.nextRunAt!).getTime()).toBeGreaterThan(Date.now());
    expect(listDueJobs().some((j) => j.id === job.id)).toBe(false); // not due yet

    // Backdate next_run_at into the past to simulate "it's time" without
    // waiting for a real 8am — a DB-level test shortcut, not something the
    // app itself ever does.
    db.query("UPDATE jobs SET next_run_at = ? WHERE id = ?").run(
      new Date(Date.now() - 60_000).toISOString(),
      job.id
    );
    expect(listDueJobs().some((j) => j.id === job.id)).toBe(true);

    const ranJobIds = await runDueJobs({ tools: [] });
    expect(ranJobIds).toContain(job.id);

    const afterRun = getJob(job.id)!;
    expect(afterRun.lastRunAt).not.toBeNull();
    expect(new Date(afterRun.nextRunAt!).getTime()).toBeGreaterThan(Date.now());

    const scheduled = listSessions().find((s) => s.trigger === "scheduled" && s.title === job.name);
    expect(scheduled?.status).toBe("FINISHED");
  },
  30_000
);

test(
  "triggerJob runs an approved job immediately regardless of its cron schedule, without blocking on the run",
  async () => {
    const job = createApprovedJob({ name: "run-now-job", cron: "0 8 * * *", goal: "Reply with exactly: run now works" });
    expect(listDueJobs().some((j) => j.id === job.id)).toBe(false); // not due yet — triggerJob ignores that

    const before = Date.now();
    const sessionId = await triggerJob(job.id, { tools: [] });
    expect(Date.now() - before).toBeLessThan(2_000); // returns right away, doesn't wait for the run to finish

    const afterTrigger = getJob(job.id)!;
    expect(afterTrigger.lastRunAt).not.toBeNull();

    const { getSession } = await import("../src/db/sessions.ts");
    for (let i = 0; i < 60 && getSession(sessionId)?.status !== "FINISHED"; i++) {
      await new Promise((r) => setTimeout(r, 500));
    }
    expect(getSession(sessionId)?.status).toBe("FINISHED");
    expect(getSession(sessionId)?.trigger).toBe("scheduled");
  },
  30_000
);

test("triggerJob throws for an unknown job id", async () => {
  await expect(triggerJob("does-not-exist", { tools: [] })).rejects.toThrow(/Unknown job/);
});

test("triggerJob refuses a job still awaiting review — approval isn't a formality it can skip", async () => {
  const job = proposeJob({ name: "still-pending", cron: "0 8 * * *", goal: "goal" });
  await expect(triggerJob(job.id, { tools: [] })).rejects.toThrow(/not approved/);
  deleteJob(job.id);
});

test(
  "a run_once job deletes itself instead of advancing next_run_at",
  async () => {
    const job = createApprovedJob({
      name: "one-shot",
      cron: "0 8 * * *",
      goal: "Reply with exactly: one-shot works",
      runOnce: true,
    });
    expect(job.runOnce).toBe(true);

    const sessionId = await triggerJob(job.id, { tools: [] });
    // Deleted synchronously before the run even starts (see tick.ts's runJob) — no polling needed.
    expect(getJob(job.id)).toBeNull();

    const { getSession } = await import("../src/db/sessions.ts");
    for (let i = 0; i < 60 && getSession(sessionId)?.status !== "FINISHED"; i++) {
      await new Promise((r) => setTimeout(r, 500));
    }
    expect(getSession(sessionId)?.status).toBe("FINISHED");
  },
  30_000
);

test("proposeJob lands 'proposed'; approveJob makes it live and recomputes next_run_at from now", () => {
  const job = proposeJob({ name: "agent-proposed", cron: "0 8 * * *", goal: "goal" });
  expect(job.status).toBe("proposed");
  expect(listDueJobs().some((j) => j.id === job.id)).toBe(false); // proposed jobs never appear here

  const approved = approveJob(job.id);
  expect(approved.status).toBe("approved");
  expect(new Date(approved.nextRunAt!).getTime()).toBeGreaterThan(Date.now());

  deleteJob(job.id);
});

test("createApprovedJob lands 'approved' directly — a human filling the form IS the approval", () => {
  const job = createApprovedJob({ name: "human-created", cron: "0 8 * * *", goal: "goal" });
  expect(job.status).toBe("approved");
  deleteJob(job.id);
});

test("approveJob refuses a job that isn't a pending proposal", () => {
  const job = createApprovedJob({ name: "already-approved", cron: "0 8 * * *", goal: "goal" });
  expect(() => approveJob(job.id)).toThrow(/not a pending proposal/);
  deleteJob(job.id);
});

test("rejectProposedJob removes the proposal; refuses anything not still pending", () => {
  const job = proposeJob({ name: "to-reject", cron: "0 8 * * *", goal: "goal" });
  rejectProposedJob(job.id);
  expect(getJob(job.id)).toBeNull();

  const approved = createApprovedJob({ name: "not-a-proposal", cron: "0 8 * * *", goal: "goal" });
  expect(() => rejectProposedJob(approved.id)).toThrow(/not a pending proposal/);
  deleteJob(approved.id);
});

test("deactivateJob stops it firing; reactivateJob restores it and recomputes next_run_at", () => {
  const job = createApprovedJob({ name: "to-deactivate", cron: "0 8 * * *", goal: "goal" });

  const deactivated = deactivateJob(job.id);
  expect(deactivated.status).toBe("deactivated");
  expect(listDueJobs().some((j) => j.id === job.id)).toBe(false);
  expect(() => deactivateJob(job.id)).toThrow(/not approved/); // already deactivated

  const reactivated = reactivateJob(job.id);
  expect(reactivated.status).toBe("approved");
  expect(() => reactivateJob(job.id)).toThrow(/not deactivated/); // already approved

  deleteJob(job.id);
});

test("deleteDeactivatedJob permanently removes a deactivated job; refuses anything still live", () => {
  const job = createApprovedJob({ name: "to-delete", cron: "0 8 * * *", goal: "goal" });
  expect(() => deleteDeactivatedJob(job.id)).toThrow(/not deactivated/);

  deactivateJob(job.id);
  deleteDeactivatedJob(job.id);
  expect(getJob(job.id)).toBeNull();
});

test("updateJob edits name/goal without touching cron-derived next_run_at", () => {
  const job = createApprovedJob({ name: "old-name", cron: "0 8 * * *", goal: "old goal" });
  const before = job.nextRunAt;

  const updated = updateJob(job.id, { name: "new-name", goal: "new goal" });
  expect(updated.name).toBe("new-name");
  expect(updated.goal).toBe("new goal");
  expect(updated.cron).toBe("0 8 * * *"); // untouched field preserved
  expect(updated.nextRunAt).toBe(before); // cron didn't change, so neither should this

  deleteJob(job.id);
});

test("updateJob recomputes next_run_at when cron changes", () => {
  const job = createApprovedJob({ name: "cron-change", cron: "0 8 * * *", goal: "goal" });
  const before = job.nextRunAt;

  const updated = updateJob(job.id, { cron: "0 0 1 1 *" }); // next Jan 1st — very unlikely to match "before"
  expect(updated.cron).toBe("0 0 1 1 *");
  expect(updated.nextRunAt).not.toBe(before);

  deleteJob(job.id);
});

test("updateJob throws for an unknown job id", () => {
  expect(() => updateJob("does-not-exist", { name: "x" })).toThrow(/Unknown job/);
});

test("listJobs orders newest first, so a fresh proposal isn't buried below existing jobs", () => {
  const older = createApprovedJob({ name: "older-job", cron: "0 8 * * *", goal: "goal" });
  const newer = proposeJob({ name: "newer-proposal", cron: "0 8 * * *", goal: "goal" });

  const jobs = listJobs();
  const olderIndex = jobs.findIndex((j) => j.id === older.id);
  const newerIndex = jobs.findIndex((j) => j.id === newer.id);
  expect(newerIndex).toBeLessThan(olderIndex);

  deleteJob(older.id);
  deleteJob(newer.id);
});

test("rescheduleSooner pulls next_run_at in, but never pushes it out", () => {
  const job = createApprovedJob({ name: "reschedule-target", cron: "0 8 * * *", goal: "goal" });
  const farFuture = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  db.query("UPDATE jobs SET next_run_at = ? WHERE id = ?").run(farFuture, job.id);

  rescheduleSooner(job.id, 30 * 60 * 1000); // 30 min from now — earlier than tomorrow
  expect(getJob(job.id)!.nextRunAt).not.toBe(farFuture);
  expect(new Date(getJob(job.id)!.nextRunAt!).getTime()).toBeLessThan(new Date(farFuture).getTime());
  expect(getJob(job.id)!.retryPending).toBe(true);

  const pulledIn = getJob(job.id)!.nextRunAt!;
  rescheduleSooner(job.id, 24 * 60 * 60 * 1000); // 24h from now — later than the already-pulled-in time
  expect(getJob(job.id)!.nextRunAt).toBe(pulledIn); // unchanged, never pushed later

  deleteJob(job.id);
});

test("retryLaterIfTransientFailure reschedules a recurring job sooner only on a retryable ERROR", () => {
  const job = createApprovedJob({ name: "transient-failure-job", cron: "0 8 * * *", goal: "goal" });
  const originalNextRunAt = getJob(job.id)!.nextRunAt!;

  const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  setStatus(s.id, "ERROR");
  appendEvent(s.id, { type: "error", message: "network blip", retryable: true });

  retryLaterIfTransientFailure(job, s.id);
  expect(new Date(getJob(job.id)!.nextRunAt!).getTime()).toBeLessThan(new Date(originalNextRunAt).getTime());
  expect(getJob(job.id)!.retryPending).toBe(true);

  markRun(job.id);
  expect(getJob(job.id)!.retryPending).toBe(false); // the retry attempt (this run) consumed the flag

  deleteJob(job.id);
});

test("retryLaterIfTransientFailure leaves next_run_at untouched for a non-retryable ERROR", () => {
  const job = createApprovedJob({ name: "non-retryable-failure-job", cron: "0 8 * * *", goal: "goal" });
  const originalNextRunAt = getJob(job.id)!.nextRunAt!;

  const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  setStatus(s.id, "ERROR");
  appendEvent(s.id, { type: "error", message: "bad prompt", retryable: false });

  retryLaterIfTransientFailure(job, s.id);
  expect(getJob(job.id)!.nextRunAt).toBe(originalNextRunAt);

  deleteJob(job.id);
});

test("retryLaterIfTransientFailure never touches a one-shot job — it already deleted itself", () => {
  const job = createApprovedJob({ name: "one-shot-job", cron: "0 8 * * *", goal: "goal", runOnce: true });

  const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  setStatus(s.id, "ERROR");
  appendEvent(s.id, { type: "error", message: "network blip", retryable: true });

  expect(() => retryLaterIfTransientFailure(job, s.id)).not.toThrow();
  deleteJob(job.id);
});
