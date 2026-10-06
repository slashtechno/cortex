// A job run settles once. The sleep reconcile and the aborted run's own completion both report the same
// session, and a person pressing Stop is neither a failure nor worth a notice.
import { expect, test } from "bun:test";
import { useConfigOverride } from "../helpers/config.ts";
import { trackJob } from "../helpers/fixtures.ts";
import { mockSrcModule } from "../helpers/mockModule.ts";
import { stallingModel } from "../helpers/mockModel.ts";

await mockSrcModule(
  "models/registry.ts",
  () => ({ resolveModel: async () => ({ model: stallingModel(), kind: "openai-compatible" }) }) as any
);
const notices: { title: string; message: string }[] = [];
await mockSrcModule<typeof import("../../src/notifications/notify.ts")>("notifications/notify.ts", () => ({
  notify: async (n) => void notices.push(n),
}));
useConfigOverride("agent", { auto_continue: "never" });

const { createApprovedJob, getJob } = await import("../../src/scheduler/jobs.ts");
const { runDueJobs, recordJobOutcome } = await import("../../src/scheduler/tick.ts");
const { reconcileStaleRunningSessions } = await import("../../src/run/recovery.ts");
const { requestStop } = await import("../../src/run/abort.ts");
const { listSessions, getSession } = await import("../../src/db/sessions.ts");
const { db } = await import("../../src/db/client.ts");

// Starts the job through the tick's own path and returns its session once the run is live.
async function startStalledRun(name: string) {
  const job = trackJob(createApprovedJob({ name, cron: "0 0 1 1 *", goal: "go" }));
  db.query("UPDATE jobs SET next_run_at = ? WHERE id = ?").run(new Date(Date.now() - 60_000).toISOString(), job.id);
  const finished = runDueJobs({ tools: [] });
  const deadline = Date.now() + 3000;
  let session = listSessions().find((s) => s.jobId === job.id);
  while ((!session || getSession(session.id)!.status !== "RUNNING") && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 10));
    session = listSessions().find((s) => s.jobId === job.id);
  }
  return { job, session: session!, finished };
}

test("a run recovered after a sleep and then finishing aborted is counted as one failure, with no 'User stopped' notice", async () => {
  const { job, session, finished } = await startStalledRun("sleep-then-abort");
  notices.length = 0;
  db.query("UPDATE events SET ts = ? WHERE session_id = ?").run(new Date(Date.now() - 3 * 3600_000).toISOString(), session.id);

  // What the tick does on waking: reconcile the stale run, then settle its job.
  reconcileStaleRunningSessions(2 * 3600_000);
  recordJobOutcome(getJob(job.id)!, session.id);
  await finished; // the aborted run now completes and settles the same session

  expect(getJob(job.id)!.consecutiveFailures).toBe(1);
  expect(notices.filter((n) => n.message.includes("User stopped"))).toHaveLength(0);
});

test("a person stopping a scheduled run neither counts as a failure nor sends a notice", async () => {
  const { job, session, finished } = await startStalledRun("stopped-by-user");
  notices.length = 0;
  requestStop(session.id);
  await finished;

  expect(getSession(session.id)!.status).toBe("ERROR");
  expect(getJob(job.id)!.consecutiveFailures).toBe(0);
  expect(notices).toHaveLength(0);
});
