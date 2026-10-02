// Jobs CRUD and scheduling rules; offline.
import { expect, test } from "bun:test";
import { trackJob } from "../helpers/fixtures.ts";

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
  rescheduleSooner,
} = await import("../../src/scheduler/jobs.ts");
const { db } = await import("../../src/db/client.ts");

test("proposeJob lands 'proposed'; approveJob makes it live and recomputes next_run_at from now", () => {
  const job = trackJob(proposeJob({ name: "agent-proposed", cron: "0 8 * * *", goal: "goal" }));
  expect(job.status).toBe("proposed");
  expect(listDueJobs().some((j) => j.id === job.id)).toBe(false); // proposed jobs never appear here

  const approved = approveJob(job.id);
  expect(approved.status).toBe("approved");
  expect(new Date(approved.nextRunAt!).getTime()).toBeGreaterThan(Date.now());
});

test("createApprovedJob lands 'approved' directly — a human filling the form IS the approval", () => {
  const job = trackJob(createApprovedJob({ name: "human-created", cron: "0 8 * * *", goal: "goal" }));
  expect(job.status).toBe("approved");
});

test("approveJob refuses a job that isn't a pending proposal", () => {
  const job = trackJob(createApprovedJob({ name: "already-approved", cron: "0 8 * * *", goal: "goal" }));
  expect(() => approveJob(job.id)).toThrow(/not a pending proposal/);
});

test("rejectProposedJob removes the proposal; refuses anything not still pending", () => {
  const job = trackJob(proposeJob({ name: "to-reject", cron: "0 8 * * *", goal: "goal" }));
  rejectProposedJob(job.id);
  expect(getJob(job.id)).toBeNull();

  const approved = trackJob(createApprovedJob({ name: "not-a-proposal", cron: "0 8 * * *", goal: "goal" }));
  expect(() => rejectProposedJob(approved.id)).toThrow(/not a pending proposal/);
});

test("deactivateJob stops it firing; reactivateJob restores it and recomputes next_run_at", () => {
  const job = trackJob(createApprovedJob({ name: "to-deactivate", cron: "0 8 * * *", goal: "goal" }));

  const deactivated = deactivateJob(job.id);
  expect(deactivated.status).toBe("deactivated");
  expect(listDueJobs().some((j) => j.id === job.id)).toBe(false);
  expect(() => deactivateJob(job.id)).toThrow(/not approved/); // already deactivated

  const reactivated = reactivateJob(job.id);
  expect(reactivated.status).toBe("approved");
  expect(() => reactivateJob(job.id)).toThrow(/not deactivated/); // already approved
});

test("deleteDeactivatedJob permanently removes a deactivated job; refuses anything still live", () => {
  const job = trackJob(createApprovedJob({ name: "to-delete", cron: "0 8 * * *", goal: "goal" }));
  expect(() => deleteDeactivatedJob(job.id)).toThrow(/not deactivated/);

  deactivateJob(job.id);
  deleteDeactivatedJob(job.id);
  expect(getJob(job.id)).toBeNull();
});

test("updateJob edits name/goal without touching cron-derived next_run_at", () => {
  const job = trackJob(createApprovedJob({ name: "old-name", cron: "0 8 * * *", goal: "old goal" }));
  const before = job.nextRunAt;

  const updated = updateJob(job.id, { name: "new-name", goal: "new goal" });
  expect(updated.name).toBe("new-name");
  expect(updated.goal).toBe("new goal");
  expect(updated.cron).toBe("0 8 * * *"); // untouched field preserved
  expect(updated.nextRunAt).toBe(before); // cron didn't change, so neither should this
});

test("updateJob recomputes next_run_at when cron changes", () => {
  const job = trackJob(createApprovedJob({ name: "cron-change", cron: "0 8 * * *", goal: "goal" }));
  const before = job.nextRunAt;

  const updated = updateJob(job.id, { cron: "0 0 1 1 *" }); // next Jan 1st — very unlikely to match "before"
  expect(updated.cron).toBe("0 0 1 1 *");
  expect(updated.nextRunAt).not.toBe(before);
});

test("updateJob throws for an unknown job id", () => {
  expect(() => updateJob("does-not-exist", { name: "x" })).toThrow(/Unknown job/);
});

test("listJobs orders newest first, so a fresh proposal isn't buried below existing jobs", () => {
  const older = trackJob(createApprovedJob({ name: "older-job", cron: "0 8 * * *", goal: "goal" }));
  const newer = trackJob(proposeJob({ name: "newer-proposal", cron: "0 8 * * *", goal: "goal" }));

  const jobs = listJobs();
  const olderIndex = jobs.findIndex((j) => j.id === older.id);
  const newerIndex = jobs.findIndex((j) => j.id === newer.id);
  expect(newerIndex).toBeLessThan(olderIndex);
});

test("rescheduleSooner pulls next_run_at in, but never pushes it out", () => {
  const job = trackJob(createApprovedJob({ name: "reschedule-target", cron: "0 8 * * *", goal: "goal" }));
  const farFuture = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  db.query("UPDATE jobs SET next_run_at = ? WHERE id = ?").run(farFuture, job.id);

  rescheduleSooner(job.id, 30 * 60 * 1000); // 30 min from now — earlier than tomorrow
  expect(getJob(job.id)!.nextRunAt).not.toBe(farFuture);
  expect(new Date(getJob(job.id)!.nextRunAt!).getTime()).toBeLessThan(new Date(farFuture).getTime());
  expect(getJob(job.id)!.retryPending).toBe(true);

  const pulledIn = getJob(job.id)!.nextRunAt!;
  rescheduleSooner(job.id, 24 * 60 * 60 * 1000); // 24h from now — later than the already-pulled-in time
  expect(getJob(job.id)!.nextRunAt).toBe(pulledIn); // unchanged, never pushed later
});
