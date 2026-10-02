// Two overlapping scheduler ticks start each due job once.
import { expect, test } from "bun:test";
import { mockSrcModule } from "../helpers/mockModule.ts";
import { trackJob } from "../helpers/fixtures.ts";

const started: string[] = [];
let releaseFirst: () => void = () => {};
const firstDone = new Promise<void>((r) => (releaseFirst = r));
await mockSrcModule("run/startRun.ts", () => ({
  startRun: (sessionId: string) => {
    started.push(sessionId);
    return started.length === 1 ? firstDone : Promise.resolve();
  },
}) as any);

const { createApprovedJob } = await import("../../src/scheduler/jobs.ts");
const { runDueJobs } = await import("../../src/scheduler/tick.ts");
const { db } = await import("../../src/db/client.ts");
const { getSession } = await import("../../src/db/sessions.ts");

test("overlapping ticks start each due job once", async () => {
  const ids = ["fire-a", "fire-b"].map((name) => {
    const job = trackJob(createApprovedJob({ name, cron: "0 8 * * *", goal: name }));
    db.query("UPDATE jobs SET next_run_at = ? WHERE id = ?").run(new Date(Date.now() - 60_000).toISOString(), job.id);
    return job.id;
  });

  const tick1 = runDueJobs({ tools: [] }, 50);
  await new Promise((r) => setTimeout(r, 20));
  const tick2 = runDueJobs({ tools: [] }, 50);
  setTimeout(releaseFirst, 100);
  await Promise.all([tick1, tick2]);

  const jobIdsStarted = started.map((sid) => getSession(sid)!.jobId);
  for (const id of ids) expect(jobIdsStarted.filter((j) => j === id).length).toBe(1);
});
