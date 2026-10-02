// Live: a due job runs through startRun with a real Ollama Cloud model call.
import { expect, test } from "bun:test";
import { trackJob, waitForStatus } from "../helpers/fixtures.ts";

const { createApprovedJob } = await import("../../src/scheduler/jobs.ts");
const { triggerJob } = await import("../../src/scheduler/tick.ts");
const { getSession } = await import("../../src/db/sessions.ts");

test(
  "triggerJob runs an approved job to FINISHED, tagged 'scheduled'",
  async () => {
    const job = trackJob(createApprovedJob({ name: "live-run-now", cron: "0 8 * * *", goal: "Reply with exactly: run now works" }));
    const sessionId = await triggerJob(job.id, { tools: [] });
    await waitForStatus(sessionId, ["FINISHED"], 25_000);
    expect(getSession(sessionId)?.trigger).toBe("scheduled");
  },
  30_000
);
