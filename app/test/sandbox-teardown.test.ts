// Regression for a real container leak found while verifying the rewrite's Phase 4 cutover
// checklist ("confirm sandbox create/destroy doesn't leak containers under real scheduler load"):
// sandbox/manager.ts's destroySandbox() was fully implemented and its own comment already said it
// should be "called on session FINISHED/ERROR/WAITING_FOR_CONFIRMATION" — but nothing in the
// codebase actually called it. Every session that ever ran workspace_exec/spawn_process leaked its
// docker container forever (only swept on the next `app` boot via reconcileSandboxesOnBoot).
//
// Live: drives a real scheduled job through triggerJob() (same entrypoint tier-checkpoint.test.ts
// uses) that calls the real workspace_exec tool, which starts a real docker container via
// sandbox/manager.ts's ensureSandbox. Requires a working docker CLI and the cortex-ts-exec:latest
// image already built locally — skips itself (not a false failure) if docker is unavailable, same
// spirit as reconcileSandboxesOnBoot's own "docker unavailable?" guard.
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";

const { createApprovedJob, deleteJob } = await import("../src/scheduler/jobs.ts");
const { triggerJob } = await import("../src/scheduler/tick.ts");
const { getSession } = await import("../src/db/sessions.ts");
const { checkPermission } = await import("../src/permissions/tiers.ts");
const { currentTools } = await import("../src/tools/index.ts");

function dockerAvailable(): boolean {
  const proc = spawnSync("docker", ["info"], { stdio: "ignore" });
  return proc.status === 0;
}

function containerRunning(sessionId: string): boolean {
  const proc = spawnSync("docker", ["ps", "-q", "--filter", `name=^cortex-sandbox-${sessionId}$`]);
  return proc.status === 0 && proc.stdout.toString().trim().length > 0;
}

async function waitFinished(sessionId: string, timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const status = getSession(sessionId)?.status;
    if (status === "FINISHED" || status === "ERROR" || status === "WAITING_FOR_CONFIRMATION") return status;
    await new Promise((r) => setTimeout(r, 500));
  }
  return getSession(sessionId)?.status;
}

test(
  "a sandbox created by workspace_exec is torn down once its session reaches FINISHED",
  async () => {
    if (!dockerAvailable()) {
      console.warn("docker unavailable in this environment — skipping sandbox-teardown test");
      return;
    }

    const job = createApprovedJob({
      name: "sandbox-teardown-test-job",
      cron: "0 8 * * *",
      goal: 'Use workspace_exec to run: echo teardown-check. Then reply "done".',
    });
    const sessionId = await triggerJob(job.id, { tools: await currentTools(), checkPermission });

    const status = await waitFinished(sessionId);
    expect(status).toBe("FINISHED");

    // destroySandbox is fire-and-forget from loop.ts (never blocks the run's own return) — give the
    // docker stop a moment to actually land before asserting it's gone.
    let stillRunning = containerRunning(sessionId);
    for (let i = 0; i < 20 && stillRunning; i++) {
      await new Promise((r) => setTimeout(r, 250));
      stillRunning = containerRunning(sessionId);
    }
    expect(stillRunning).toBe(false);

    deleteJob(job.id);
  },
  60_000
);
