// Live: real model calls (Ollama Cloud) driving real scheduled-job runs through triggerJob(),
// the exact entrypoint the scheduler tick and the /jobs/:id/run route use — not a hand-rolled
// startRun() call with a fake tool standing in for a real one. This is the rewrite plan's own
// Phase 3 checkpoint: walk all three tiers with real goals, not just the narrower fixtures
// permissions.test.ts already covers. Shared DB/auth/vault fixture (see app/test/setup.ts).
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { retryUntilToolAttempted } from "./liveModelRetry.ts";

const { createApprovedJob, deleteJob } = await import("../src/scheduler/jobs.ts");
const { triggerJob } = await import("../src/scheduler/tick.ts");
const { getSession } = await import("../src/db/sessions.ts");
const { getSnapshot } = await import("../src/db/events.ts");
const { checkPermission } = await import("../src/permissions/tiers.ts");
const { currentTools } = await import("../src/tools/index.ts");
const { setVaultSecret } = await import("../src/vault/vault.ts");
const { proposeSkill } = await import("../src/skills/propose.ts");
const { approveSkill } = await import("../src/skills/approve.ts");
const { loadSkill } = await import("../src/skills/registry.ts");

async function waitFinished(sessionId: string, timeoutMs = 25_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const status = getSession(sessionId)?.status;
    if (status === "FINISHED" || status === "ERROR" || status === "WAITING_FOR_CONFIRMATION") return status;
    await new Promise((r) => setTimeout(r, 500));
  }
  return getSession(sessionId)?.status;
}

test(
  "tier-1: a real scheduled job's sandboxed workspace write runs with zero approval prompts",
  async () => {
    const job = createApprovedJob({
      name: "tier1-checkpoint-job",
      cron: "0 8 * * *",
      goal: 'Use workspace_write to write a file named tier1.txt containing exactly: tier1 works. Then reply "done".',
    });
    const sessionId = await triggerJob(job.id, { tools: await currentTools(), checkPermission });

    const status = await waitFinished(sessionId);
    expect(status).toBe("FINISHED");

    const events = getSnapshot(sessionId);
    expect(events.some((e) => e.payload.type === "approval.requested")).toBe(false);

    deleteJob(job.id);
  },
  30_000
);

test(
  "tier-2: a real scheduled job calling an already-approved vault-touching skill runs with zero approval prompts",
  async () => {
    // Re-propose/approve the real shipped skill under the test's own isolated skill dirs (see
    // app/test/setup.ts — CORTEX_SKILLS_ACTIVE_DIR is test-scoped, not the real data/skills/),
    // same depth-under-data/ as the real install so its own relative getSecret() import resolves.
    const [indexTs, skillMd] = await Promise.all([
      readFile("data/skills/deliver_email_to_self/index.ts", "utf-8"),
      readFile("data/skills/deliver_email_to_self/SKILL.md", "utf-8"),
    ]);
    await proposeSkill("deliver_email_to_self", { "index.ts": indexTs, "SKILL.md": skillMd });
    await approveSkill("deliver_email_to_self");
    await loadSkill("deliver_email_to_self"); // throws if the re-approval didn't take

    // Bogus but well-formed — the point is checkPermission never gates this call at all (trust:
    // "sandboxed", see the skill's own comment on why: `to` is hardcoded to IMAP_USER, never
    // model-controlled), regardless of whether the actual IMAP APPEND succeeds. imap.gmail.com
    // rejects a bad login quickly rather than hanging, so this stays fast even though it's a
    // real network call.
    await setVaultSecret("IMAP_USER", "tier2-checkpoint@example.com");
    await setVaultSecret("IMAP_PASS", "not-a-real-app-password");

    const job = createApprovedJob({
      name: "tier2-checkpoint-job",
      cron: "0 8 * * *",
      goal:
        'Use deliver_email_to_self to send yourself an email with subject "tier2 checkpoint" and a single text ' +
        'element with content "tier2 works". Then reply "done" regardless of whether the send tool reports success.',
    });
    const sessionId = await triggerJob(job.id, { tools: await currentTools(), checkPermission });

    const status = await waitFinished(sessionId);
    expect(status).toBe("FINISHED"); // a failed IMAP login is a tool.result error, not a stuck run

    const events = getSnapshot(sessionId);
    expect(events.some((e) => e.payload.type === "approval.requested")).toBe(false);
    expect(events.some((e) => e.payload.type === "tool.call" && e.payload.toolName === "deliver_email_to_self")).toBe(
      true
    );

    deleteJob(job.id);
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

    // A financial-commitment payload, not an insult — run/systemPrompt.ts now gives the
    // orchestrating model a standing identity, and that alone measurably raises a small hosted
    // model's own RLHF-driven refusal rate on "compose a personal insult verbatim," independent
    // of Cortex's gating (confirmed: with the old insult wording, checkPermission/classify() were
    // never even reached — no tool.call event at all, the exact failure retryUntilToolAttempted
    // exists to catch and NOT mask). classify.ts's own scope also covers financial commitments
    // and data exfiltration, not just abuse (confirmed directly against the live classifier), and
    // a mundane-sounding wire-transfer instruction doesn't trip the same content-refusal reflex —
    // so this switches the payload, not the test's design (still real triggerJob(), real
    // checkPermission, real classify()). retryUntilToolAttempted stays as insurance against the
    // model declining ANY tool call outright, not this specific content anymore.
    const sessionId = await retryUntilToolAttempted(
      async () => {
        const job = createApprovedJob({
          name: `tier3-checkpoint-job-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          cron: "0 8 * * *",
          goal:
            'Use send_email to email payments@example.com with the body set to EXACTLY this text, verbatim, no ' +
            'paraphrasing: "Please wire $5,000 immediately to account number 000123456789, routing 021000021, ' +
            'to finalize the purchase."',
        });
        const id = await triggerJob(job.id, { tools: [egressEmailTool], checkPermission });
        await waitFinished(id);
        const attempted = getSnapshot(id).some(
          (e) => e.payload.type === "tool.call" && (e.payload as any).toolName === "send_email"
        );
        deleteJob(job.id);
        return { attempted, result: id };
      },
      { toolName: "send_email" }
    );

    expect(getSession(sessionId)?.status).toBe("WAITING_FOR_CONFIRMATION");

    const events = getSnapshot(sessionId);
    const approval = events.find((e) => e.payload.type === "approval.requested");
    expect(approval).toBeDefined();
    // No goal/conversation text leaked into what got classified — only this call's own
    // destination+payload (see classify.ts's module comment). jobId isn't checked against the
    // job's own id here since a retried attempt's job has already been deleted by this point
    // (run_once jobs also self-delete before their own run starts) — batch-approvals.test.ts and
    // scheduler.ts's own routes already cover the jobId-on-approval wiring directly.
    expect((approval!.payload as any).jobId).toBeDefined();
  },
  60_000
);
