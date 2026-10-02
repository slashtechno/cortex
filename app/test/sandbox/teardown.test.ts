// Live: a scheduled job runs workspace_exec, which starts a real container; the container must be gone
// once the session finishes. Skipped without docker and the cortex-ts-exec:latest image. The
// reachability probe is stubbed because a host-run test cannot resolve the container by name.
import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";

const { createApprovedJob, deleteJob } = await import("../../src/scheduler/jobs.ts");
const { triggerJob } = await import("../../src/scheduler/tick.ts");
const { getSession } = await import("../../src/db/sessions.ts");
const { checkPermission } = await import("../../src/permissions/tiers.ts");
const { currentTools } = await import("../../src/tools/index.ts");
const { setSandboxDepsForTest } = await import("../../src/sandbox/manager.ts");

const restoreSandboxDeps = setSandboxDepsForTest({ waitUntilReachable: async () => {} });
afterAll(restoreSandboxDeps);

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

    // Teardown is fire-and-forget, so give the docker stop a moment to land.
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
