// The batch approvals routes skip alwaysRequiresHuman approvals and resolve the rest. Routes run
// through Hono's in-process request(); resuming a denied call uses a scripted model.
import { expect, test } from "bun:test";
import { useConfigOverride } from "../helpers/config.ts";
import { seedPendingApproval, trackJob, waitForStatus } from "../helpers/fixtures.ts";
import { mockSrcModule } from "../helpers/mockModule.ts";
import { scriptedModel } from "../helpers/mockModel.ts";

await mockSrcModule(
  "models/registry.ts",
  () => ({ resolveModel: async () => ({ model: scriptedModel([{ text: "ok" }]), kind: "openai-compatible" }) }) as any
);
useConfigOverride("agent", { auto_continue: "never" });

const { schedulerRoutes } = await import("../../src/routes/scheduler.ts");
const { createApprovedJob } = await import("../../src/scheduler/jobs.ts");
const { getSession } = await import("../../src/db/sessions.ts");

test("batch-decide skips an alwaysRequiresHuman approval and resolves only the rest", async () => {
  const job = trackJob(createApprovedJob({ name: "batch-approval-test-job", cron: "0 8 * * *", goal: "goal" }));
  const egressA = seedPendingApproval({ callId: "batch-a", toolName: "send_email", jobId: job.id });
  const egressB = seedPendingApproval({ callId: "batch-b", toolName: "send_email", jobId: job.id });
  const takeover = seedPendingApproval({ callId: "batch-c", toolName: "browser_request_takeover", alwaysRequiresHuman: true, jobId: job.id });

  const listRes = await schedulerRoutes.request(`/jobs/${job.id}/approvals`);
  expect(listRes.status).toBe(200);
  const listed = (await listRes.json()) as Array<{ callId: string; alwaysRequiresHuman: boolean }>;
  expect(listed.length).toBe(3);
  expect(listed.find((a) => a.callId === "batch-c")?.alwaysRequiresHuman).toBe(true);

  const decideRes = await schedulerRoutes.request(`/jobs/${job.id}/approvals/decide`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ approved: false }),
  });
  expect(decideRes.status).toBe(202);
  expect(((await decideRes.json()) as { decided: number }).decided).toBe(2);

  await waitForStatus(egressA.id, ["FINISHED"]);
  await waitForStatus(egressB.id, ["FINISHED"]);
  // A takeover needs a person in that session, so it stays pending.
  expect(getSession(takeover.id)?.status).toBe("WAITING_FOR_CONFIRMATION");
}, 25_000);
