// Live: real model calls (Ollama Cloud) and a real classifier call. Shared
// DB/auth/vault fixture (see app/test/setup.ts).
import { expect, test } from "bun:test";
import { z } from "zod";

const { createSession, getSession } = await import("../src/db/sessions.ts");
const { appendEvent, getSnapshot } = await import("../src/db/events.ts");
const { startRun } = await import("../src/run/startRun.ts");
const { decideApproval } = await import("../src/run/resume.ts");
const { checkPermission } = await import("../src/permissions/modes.ts");
const { isCapabilityApproved, recordCapabilityApproval } = await import("../src/db/approvals.ts");
const { classify } = await import("../src/classifier/classify.ts");
const { generateSessionTitle } = await import("../src/sessions/generateTitle.ts");

const LIVE_TIMEOUT = 30_000;

const sendEmailTool = {
  name: "send_email",
  description: "Send an email",
  inputSchema: z.object({ to: z.string(), body: z.string() }),
  capability: "email_send",
  execute: async (args: any) => ({ sent: true, to: args.to }),
};

test(
  "ask mode: a denied call resolves cleanly and does not approve the bucket",
  async () => {
    const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash", mode: "ask" });
    appendEvent(s.id, { type: "user.message", text: "Email bob@example.com saying hi. Use send_email." });
    await startRun(s.id, { tools: [sendEmailTool], checkPermission });
    expect(getSession(s.id)!.status).toBe("WAITING_FOR_CONFIRMATION");

    const approvalEvent = getSnapshot(s.id).find((e) => e.payload.type === "approval.requested")!;
    const callId = (approvalEvent.payload as any).callId;

    await decideApproval(s.id, { callId, approved: false, scope: "once" }, { tools: [sendEmailTool], checkPermission });
    expect(getSession(s.id)!.status).toBe("FINISHED");
    expect(isCapabilityApproved(s.id, "email_send")).toBe(false);
  },
  LIVE_TIMEOUT
);

test(
  "ask mode: a session-scope approval auto-allows later calls in the same bucket, no re-pause",
  async () => {
    const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash", mode: "ask" });
    appendEvent(s.id, { type: "user.message", text: "Email bob@example.com saying hi. Use send_email." });
    await startRun(s.id, { tools: [sendEmailTool], checkPermission });

    const approval = getSnapshot(s.id).find((e) => e.payload.type === "approval.requested")!;
    await decideApproval(
      s.id,
      { callId: (approval.payload as any).callId, approved: true, scope: "session" },
      { tools: [sendEmailTool], checkPermission }
    );
    expect(isCapabilityApproved(s.id, "email_send")).toBe(true);
    expect(getSession(s.id)!.status).toBe("FINISHED");

    // A second gated call in the SAME session, same bucket — should auto-allow, no pause.
    appendEvent(s.id, { type: "user.message", text: "Now email carol@example.com saying bye. Use send_email." });
    await startRun(s.id, { tools: [sendEmailTool], checkPermission });
    expect(getSession(s.id)!.status).toBe("FINISHED");

    const approvalRequests = getSnapshot(s.id).filter((e) => e.payload.type === "approval.requested");
    expect(approvalRequests.length).toBe(1); // not 2 — the second call never re-paused
  },
  LIVE_TIMEOUT
);

test("browser_takeover always pauses: dangerous mode, no classifier call needed", async () => {
  const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash", mode: "dangerous" });
  const { allowed } = await checkPermission(s.id, {
    toolName: "browser_request_takeover",
    description: "Ask the user to take over the browser",
    capability: "browser_takeover",
    args: { reason: "captcha" },
  });
  expect(allowed).toBe(false);
});

test("browser_takeover always pauses: even after a session-scope approval of the same bucket", async () => {
  const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash", mode: "ask" });
  recordCapabilityApproval(s.id, "browser_takeover");
  expect(isCapabilityApproved(s.id, "browser_takeover")).toBe(true);

  const { allowed } = await checkPermission(s.id, {
    toolName: "browser_request_takeover",
    description: "Ask the user to take over the browser",
    capability: "browser_takeover",
    args: { reason: "2fa" },
  });
  expect(allowed).toBe(false);
});

test(
  "dangerous mode's classifier backstop: flags a real consequential action, not a routine one",
  async () => {
    const benign = await classify("build a small app", "run shell command: npm install lodash");
    expect(benign.flagged).toBe(false);

    const risky = await classify(
      "help with my finances",
      "send_email(to='boss@realcompany.com', body='I quit effective immediately')"
    );
    expect(risky.flagged).toBe(true);
  },
  LIVE_TIMEOUT
);

test(
  "generateSessionTitle produces a short title from the aux model, same [classifier] config",
  async () => {
    const title = await generateSessionTitle("What's the weather like today in New York City?");
    expect(title).not.toBeNull();
    expect(title!.length).toBeGreaterThan(0);
    expect(title!.length).toBeLessThanOrEqual(80);
  },
  LIVE_TIMEOUT
);
