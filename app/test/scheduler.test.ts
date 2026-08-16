// Live: creates a real "scheduled" run through startRun(), which calls the
// real model (Ollama Cloud) — same as chat/heartbeat, one run shape. Shared
// DB/auth/vault fixture (see app/test/setup.ts).
import { expect, test } from "bun:test";

const { createJob, listDueJobs, getJob, updateJob, deleteJob } = await import("../src/scheduler/jobs.ts");
const { runDueJobs, triggerJob } = await import("../src/scheduler/tick.ts");
const { listSessions } = await import("../src/db/sessions.ts");
const { db } = await import("../src/db/client.ts");

test(
  "a due job runs through the same startRun() chat/scheduler/heartbeat share, tagged 'scheduled'",
  async () => {
    const job = createJob({ name: "morning-news", cron: "0 8 * * *", goal: "Reply with exactly: scheduler works" });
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
  "triggerJob runs a job immediately regardless of its cron schedule, without blocking on the run",
  async () => {
    const job = createJob({ name: "run-now-job", cron: "0 8 * * *", goal: "Reply with exactly: run now works" });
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

test(
  "a run_once job deletes itself instead of advancing next_run_at",
  async () => {
    const job = createJob({ name: "one-shot", cron: "0 8 * * *", goal: "Reply with exactly: one-shot works", runOnce: true });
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

test("updateJob edits name/goal without touching cron-derived next_run_at", () => {
  const job = createJob({ name: "old-name", cron: "0 8 * * *", goal: "old goal" });
  const before = job.nextRunAt;

  const updated = updateJob(job.id, { name: "new-name", goal: "new goal" });
  expect(updated.name).toBe("new-name");
  expect(updated.goal).toBe("new goal");
  expect(updated.cron).toBe("0 8 * * *"); // untouched field preserved
  expect(updated.nextRunAt).toBe(before); // cron didn't change, so neither should this

  deleteJob(job.id);
});

test("updateJob recomputes next_run_at when cron changes", () => {
  const job = createJob({ name: "cron-change", cron: "0 8 * * *", goal: "goal" });
  const before = job.nextRunAt;

  const updated = updateJob(job.id, { cron: "0 0 1 1 *" }); // next Jan 1st — very unlikely to match "before"
  expect(updated.cron).toBe("0 0 1 1 *");
  expect(updated.nextRunAt).not.toBe(before);

  deleteJob(job.id);
});

test("updateJob throws for an unknown job id", () => {
  expect(() => updateJob("does-not-exist", { name: "x" })).toThrow(/Unknown job/);
});
