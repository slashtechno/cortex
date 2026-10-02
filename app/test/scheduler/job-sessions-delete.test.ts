// Not live — no model/classifier call anywhere in this path, unlike batch-approvals.test.ts.
// Routes exercised directly via Hono's in-process `.request()`, same convention as
// batch-approvals.test.ts (schedulerRoutes has no auth middleware of its own — see that file's
// header comment for why this is fine).
import { expect, test } from "bun:test";

const { schedulerRoutes } = await import("../src/routes/scheduler.ts");
const { createApprovedJob, deleteJob } = await import("../src/scheduler/jobs.ts");
const { createSession, getSession, listSessions } = await import("../src/db/sessions.ts");
const { appendEvent, getSnapshot } = await import("../src/db/events.ts");

test("DELETE /jobs/:id/sessions deletes every session from that job, and only that job's", async () => {
  const job = createApprovedJob({ name: "delete-group-test-job", cron: "0 8 * * *", goal: "goal" });
  const otherJob = createApprovedJob({ name: "delete-group-test-other-job", cron: "0 9 * * *", goal: "goal" });

  const a = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash", trigger: "scheduled", jobId: job.id });
  const b = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash", trigger: "scheduled", jobId: job.id });
  appendEvent(a.id, { type: "user.message", text: "hi" });
  appendEvent(b.id, { type: "user.message", text: "hi" });
  const untouched = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash", trigger: "scheduled", jobId: otherJob.id });
  const chat = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" }); // jobId: null

  const res = await schedulerRoutes.request(`/jobs/${job.id}/sessions`, { method: "DELETE" });
  expect(res.status).toBe(200);
  const { deleted } = (await res.json()) as { deleted: number };
  expect(deleted).toBe(2);

  expect(getSession(a.id)).toBeNull();
  expect(getSession(b.id)).toBeNull();
  // ON DELETE CASCADE (schema migration) — events go with the session, not left orphaned.
  expect(getSnapshot(a.id).length).toBe(0);

  // Sessions from a different job, and an ungrouped chat, are both untouched.
  expect(getSession(untouched.id)).not.toBeNull();
  expect(getSession(chat.id)).not.toBeNull();

  deleteJob(job.id);
  deleteJob(otherJob.id);
});

test("DELETE /jobs/:id/sessions is a no-op (0 deleted) for a job with no sessions", async () => {
  const job = createApprovedJob({ name: "delete-group-empty-test-job", cron: "0 8 * * *", goal: "goal" });
  const before = listSessions().length;

  const res = await schedulerRoutes.request(`/jobs/${job.id}/sessions`, { method: "DELETE" });
  expect(res.status).toBe(200);
  const { deleted } = (await res.json()) as { deleted: number };
  expect(deleted).toBe(0);
  expect(listSessions().length).toBe(before);

  deleteJob(job.id);
});
