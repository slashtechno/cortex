// Live: decideApproval always re-enters startRun() (see run/resume.ts), which calls the real
// model (Ollama Cloud) even on a denial — same as every other resume-path test in this repo.
// Shared DB/auth/vault fixture (see app/test/setup.ts). Routes are exercised directly via
// Hono's in-process `.request()`, not over a real HTTP server — schedulerRoutes has no auth
// middleware of its own (that's applied once at the top-level `api` Hono instance in
// app/src/index.ts), so this bypasses login entirely, same as calling the handler functions
// would, just through the real route/validation layer instead of around it.
import { expect, test } from "bun:test";

const { schedulerRoutes } = await import("../src/routes/scheduler.ts");
const { createApprovedJob, deleteJob } = await import("../src/scheduler/jobs.ts");
const { createSession, getSession, setStatus } = await import("../src/db/sessions.ts");
const { appendEvent } = await import("../src/db/events.ts");

test(
  "batch-decide skips an alwaysRequiresHuman approval and resolves only the rest",
  async () => {
    const job = createApprovedJob({ name: "batch-approval-test-job", cron: "0 8 * * *", goal: "goal" });

    function seedPending(callId: string, toolName: string, alwaysRequiresHuman: boolean) {
      const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash", trigger: "scheduled", jobId: job.id });
      appendEvent(s.id, { type: "user.message", text: "go" });
      appendEvent(s.id, {
        type: "approval.requested",
        callId,
        toolName,
        args: {},
        reason: "flagged",
        jobId: job.id,
        alwaysRequiresHuman,
      });
      setStatus(s.id, "WAITING_FOR_CONFIRMATION");
      return s;
    }

    const egressA = seedPending("batch-a", "send_email", false);
    const egressB = seedPending("batch-b", "send_email", false);
    const takeover = seedPending("batch-c", "browser_request_takeover", true);

    const listRes = await schedulerRoutes.request(`/jobs/${job.id}/approvals`);
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as Array<{ callId: string; alwaysRequiresHuman: boolean }>;
    expect(listed.length).toBe(3);
    expect(listed.find((a) => a.callId === "batch-c")?.alwaysRequiresHuman).toBe(true);
    expect(listed.filter((a) => !a.alwaysRequiresHuman).length).toBe(2);

    const decideRes = await schedulerRoutes.request(`/jobs/${job.id}/approvals/decide`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approved: false }),
    });
    expect(decideRes.status).toBe(202);
    const { decided } = (await decideRes.json()) as { decided: number };
    expect(decided).toBe(2); // the two send_email approvals only — never the takeover

    for (let i = 0; i < 60; i++) {
      if (getSession(egressA.id)?.status !== "WAITING_FOR_CONFIRMATION" && getSession(egressB.id)?.status !== "WAITING_FOR_CONFIRMATION") break;
      await new Promise((r) => setTimeout(r, 500));
    }

    expect(getSession(egressA.id)?.status).not.toBe("WAITING_FOR_CONFIRMATION");
    expect(getSession(egressB.id)?.status).not.toBe("WAITING_FOR_CONFIRMATION");
    // Untouched — the whole point: a takeover still needs a human physically in that session.
    expect(getSession(takeover.id)?.status).toBe("WAITING_FOR_CONFIRMATION");

    deleteJob(job.id);
  },
  30_000
);
