// Live: a scheduled job runs workspace_exec, which starts a real container; the container must be gone
// once the session finishes. Skipped without docker and the cortex-ts-exec:latest image. The
// reachability probe is stubbed because a host-run test cannot resolve the container by name.
import { afterAll, expect, test } from "bun:test";
import { trackJob, waitForStatus } from "../helpers/fixtures.ts";
import { spawnSync } from "node:child_process";

const { createApprovedJob } = await import("../../src/scheduler/jobs.ts");
const { triggerJob } = await import("../../src/scheduler/tick.ts");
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

test.skipIf(!dockerAvailable())(
  "a sandbox created by workspace_exec is torn down once its session reaches FINISHED",
  async () => {
    const job = trackJob(createApprovedJob({
      name: "sandbox-teardown-test-job",
      cron: "0 8 * * *",
      goal: 'Use workspace_exec to run: echo teardown-check. Then reply "done".',
    }));
    const sessionId = await triggerJob(job.id, { tools: await currentTools(), checkPermission });

    await waitForStatus(sessionId, ["FINISHED"], 30_000);

    // Teardown is fire-and-forget, so give the docker stop a moment to land.
    let stillRunning = containerRunning(sessionId);
    for (let i = 0; i < 20 && stillRunning; i++) {
      await new Promise((r) => setTimeout(r, 250));
      stillRunning = containerRunning(sessionId);
    }
    expect(stillRunning).toBe(false);

  },
  60_000
);
