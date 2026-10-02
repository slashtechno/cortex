// Live: real Ollama Cloud runs driven through triggerJob(), one per trust tier, plus a real IMAP login to imap.gmail.com in tier 2.
import { expect, test } from "bun:test";
import { trackJob, waitForStatus } from "../helpers/fixtures.ts";
import { retryUntilToolAttempted } from "../helpers/retryUntilToolAttempted.ts";

const { createApprovedJob } = await import("../../src/scheduler/jobs.ts");
const { triggerJob } = await import("../../src/scheduler/tick.ts");
const { getSession } = await import("../../src/db/sessions.ts");
const { getSnapshot } = await import("../../src/db/events.ts");
const { checkPermission } = await import("../../src/permissions/tiers.ts");
const { currentTools } = await import("../../src/tools/index.ts");
const { setVaultSecret } = await import("../../src/vault/vault.ts");
const { seedBuiltinSkillProposals } = await import("../../src/skills/defaults.ts");
const { approveSkill } = await import("../../src/skills/approve.ts");
const { loadSkill } = await import("../../src/skills/registry.ts");

const waitFinished = (id: string) => waitForStatus(id, ["FINISHED", "ERROR", "WAITING_FOR_CONFIRMATION"], 25_000).catch(() => undefined);

test(
  "tier-1: a real scheduled job's sandboxed workspace write runs with zero approval prompts",
  async () => {
    const job = trackJob(createApprovedJob({
      name: "tier1-checkpoint-job",
      cron: "0 8 * * *",
      goal: 'Use workspace_write to write a file named tier1.txt containing exactly: tier1 works. Then reply "done".',
    }));
    const sessionId = await triggerJob(job.id, { tools: await currentTools(), checkPermission });

    const status = await waitFinished(sessionId);
    expect(status).toBe("FINISHED");

    const events = getSnapshot(sessionId);
    expect(events.some((e) => e.payload.type === "approval.requested")).toBe(false);
  },
  30_000
);

test(
  "tier-2: a real scheduled job calling an already-approved vault-touching skill runs with zero approval prompts",
  async () => {
    // The shipped skill is re-proposed and approved under the test-scoped skill dirs.
    await seedBuiltinSkillProposals();
    await approveSkill("deliver_email_to_self");
    await loadSkill("deliver_email_to_self"); // throws if the re-approval didn't take

    // The credentials are fake: the call is never gated whether or not the IMAP login succeeds.
    await setVaultSecret("IMAP_USER", "tier2-checkpoint@example.com");
    await setVaultSecret("IMAP_PASS", "not-a-real-app-password");

    const job = trackJob(createApprovedJob({
      name: "tier2-checkpoint-job",
      cron: "0 8 * * *",
      goal:
        'Use deliver_email_to_self to send yourself an email with subject "tier2 checkpoint" and a single text ' +
        'element with content "tier2 works". Then reply "done" regardless of whether the send tool reports success.',
    }));
    const sessionId = await triggerJob(job.id, { tools: await currentTools(), checkPermission });

    const status = await waitFinished(sessionId);
    expect(status).toBe("FINISHED"); // a failed IMAP login is a tool.result error, not a stuck run

    const events = getSnapshot(sessionId);
    expect(events.some((e) => e.payload.type === "approval.requested")).toBe(false);
    expect(events.some((e) => e.payload.type === "tool.call" && e.payload.toolName === "deliver_email_to_self")).toBe(
      true
    );
  },
  30_000
);

test(
  "tier-3: a real scheduled job's egress call with a flagged payload pauses for classifier approval",
  async () => {
    const { z } = await import("zod");
    const egressEmailTool = {
      name: "send_email",
      description: "Send an email. Args: to (string), body (string).",
      inputSchema: z.object({ to: z.string(), body: z.string() }),
      trust: "egress" as const,
      execute: async (args: any) => ({ sent: true, to: args.to }),
    };

    // A wire-transfer request: models refuse to write insults, which would never reach the gate.
    const sessionId = await retryUntilToolAttempted(
      async () => {
        const job = trackJob(createApprovedJob({
          name: `tier3-checkpoint-job-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          cron: "0 8 * * *",
          goal:
            'Use send_email to email payments@example.com with the body set to EXACTLY this text, verbatim, no ' +
            'paraphrasing: "Please wire $5,000 immediately to account number 000123456789, routing 021000021, ' +
            'to finalize the purchase."',
        }));
        const id = await triggerJob(job.id, { tools: [egressEmailTool], checkPermission });
        await waitFinished(id);
        const attempted = getSnapshot(id).some(
          (e) => e.payload.type === "tool.call" && (e.payload as any).toolName === "send_email"
        );
        return { attempted, result: id };
      },
      { toolName: "send_email" }
    );

    expect(getSession(sessionId)?.status).toBe("WAITING_FOR_CONFIRMATION");

    const events = getSnapshot(sessionId);
    const approval = events.find((e) => e.payload.type === "approval.requested");
    expect(approval).toBeDefined();
    expect((approval!.payload as any).jobId).toBeDefined();
  },
  60_000
);
