import { afterAll, expect, mock, test } from "bun:test";

const realStartRun = await import("../../src/run/startRun.ts");

// mock.restore() does not undo mock.module; the real exports are re-registered in afterAll.
const originalRealStartRun = { ...realStartRun };
const started: string[] = [];
let releaseFirst: () => void = () => {};
const firstDone = new Promise<void>((r) => (releaseFirst = r));
mock.module("../../src/run/startRun.ts", () => ({
  ...realStartRun,
  startRun: (sessionId: string) => {
    started.push(sessionId);
    return started.length === 1 ? firstDone : Promise.resolve();
  },
}));
afterAll(() => {
  mock.module("../../src/run/startRun.ts", () => originalRealStartRun);
  mock.restore();
});

const { createApprovedJob, deleteJob } = await import("../../src/scheduler/jobs.ts");
const { runDueJobs } = await import("../../src/scheduler/tick.ts");
const { db } = await import("../../src/db/client.ts");
const { getSession } = await import("../../src/db/sessions.ts");

const ids: string[] = [];
afterAll(() => ids.forEach(deleteJob));

test("overlapping ticks start each due job once", async () => {
  ids.push(... ["fire-a", "fire-b"].map((name) => {
    const job = createApprovedJob({ name, cron: "0 8 * * *", goal: name });
    db.query("UPDATE jobs SET next_run_at = ? WHERE id = ?").run(new Date(Date.now() - 60_000).toISOString(), job.id);
    return job.id;
  }));

  const tick1 = runDueJobs({ tools: [] }, 50);
  await new Promise((r) => setTimeout(r, 20));
  const tick2 = runDueJobs({ tools: [] }, 50);
  setTimeout(releaseFirst, 100);
  await Promise.all([tick1, tick2]);

  const jobIdsStarted = started.map((sid) => getSession(sid)!.jobId);
  for (const id of ids) expect(jobIdsStarted.filter((j) => j === id).length).toBe(1);
});
