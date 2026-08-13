// Live: creates a real "scheduled" run through startRun(), which calls the
// real model (Ollama Cloud) — same as chat/heartbeat, one run shape. Shared
// DB/auth/vault fixture (see app/test/setup.ts).
import { expect, test } from "bun:test";

const { createJob, listDueJobs, getJob } = await import("../src/scheduler/jobs.ts");
const { runDueJobs } = await import("../src/scheduler/tick.ts");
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
