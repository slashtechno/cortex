import { Hono } from "hono";
import { z } from "zod";
import { jsonBody, errorMessage } from "./validate.ts";
import { getSession, setTitleIfUnset } from "../db/sessions.ts";
import { upgradeTitleAfterRun } from "../sessions/generateTitle.ts";
import { appendEvent, findUserMessageByRequestId, getSnapshot, truncateEventsAfter } from "../db/events.ts";
import { startRun } from "../run/startRun.ts";
import { decideApproval } from "../run/resume.ts";
import { requestStop, isRunning, registerRun, unregisterRun } from "../run/abort.ts";
import { checkPermission } from "../permissions/tiers.ts";
import { currentTools } from "../tools/index.ts";
import { popPending } from "../attachments/attachments.ts";
import { decideEgress } from "../sandbox/egressRequests.ts";
import { compactSession } from "../run/compact.ts";

const messageTextSchema = z.object({ text: z.string().optional() });
const sendMessageSchema = messageTextSchema.extend({ requestId: z.string().min(1).max(100).optional() });
const approvalSchema = z.object({ approved: z.boolean() });
const egressSchema = z.object({ host: z.string().min(1), decision: z.enum(["session", "always", "reject"]) });

async function launchRun(id: string) {
  const tools = await currentTools();
  startRun(id, { tools, checkPermission })
    .catch((err) => console.error("run error:", err))
    .finally(() => upgradeTitleAfterRun(id).catch(() => {}));
}

// Message, retry, stop, compact and approval routes: everything that starts, steers or ends a run.
export const sessionRunRoutes = new Hono()
  // Returns 202 once the message is stored; progress arrives over the SSE stream. While a run is
  // active the message steers it instead of starting a second run.
  .post("/sessions/:id/messages", jsonBody(sendMessageSchema), async (c) => {
    const id = c.req.param("id");
    const session = getSession(id);
    if (!session) return c.notFound();
    const { text, requestId } = c.req.valid("json");

    // A retry of a POST whose response was lost: acknowledge it before the status guards below,
    // which would reject it even though the message is already stored.
    if (requestId && findUserMessageByRequestId(id, requestId) !== null) return c.json({ duplicate: true }, 202);

    // startRun() would force the status back to RUNNING and orphan the pending approval.
    if (session.status === "WAITING_FOR_CONFIRMATION") {
      return c.json({ error: "session is awaiting approval; resolve it before sending a new message" }, 409);
    }
    // Not RUNNING but registered means an on-demand compact holds the slot; no run loop is there to pick up a steer.
    if (session.status !== "RUNNING" && isRunning(id)) {
      return c.json({ error: "session is compacting; wait for it to finish before sending a new message" }, 409);
    }

    // Popped only after the guards above, so a rejected send keeps its attachments.
    const attachments = popPending(id);
    // An attachment with no caption is a valid message.
    if ((typeof text !== "string" || !text.trim()) && attachments.length === 0) {
      return c.json({ error: "text or an attachment is required" }, 400);
    }
    const messageText = typeof text === "string" ? text : "";

    appendEvent(id, {
      type: "user.message",
      text: messageText,
      attachments: attachments.length ? attachments : undefined,
      interrupted: session.status === "RUNNING" ? true : undefined,
      requestId,
    });
    // The truncated first message is the title for now; upgradeTitleAfterRun replaces it once the run ends.
    setTitleIfUnset(id, messageText.trim() || attachments.map((a) => a.filename).join(", "));

    if (session.status === "RUNNING") {
      return c.json({ queued: true }, 202); // picked up at the next step boundary
    }
    await launchRun(id);
    return c.json({ started: true }, 202);
  })
  // Retry or edit-and-resend: truncate to the user message at `seq`, optionally replace its
  // text, and start a run again.
  .post("/sessions/:id/messages/:seq/retry", jsonBody(messageTextSchema), async (c) => {
    const id = c.req.param("id");
    const seq = Number(c.req.param("seq"));
    const session = getSession(id);
    if (!session) return c.notFound();
    if (!Number.isInteger(seq) || seq < 1) return c.json({ error: "invalid seq" }, 400);
    if (session.status === "RUNNING" || session.status === "WAITING_FOR_CONFIRMATION") {
      return c.json({ error: `cannot edit/retry while session is ${session.status}` }, 409);
    }
    if (isRunning(id)) {
      return c.json({ error: "session is compacting; wait for it to finish before editing/retrying" }, 409);
    }

    const anchor = getSnapshot(id).find((e) => e.seq === seq);
    if (!anchor || anchor.payload.type !== "user.message") {
      return c.json({ error: "seq must reference a user message" }, 400);
    }

    const { text } = c.req.valid("json");
    if (typeof text === "string" && text.trim()) {
      // The edited message is re-appended with the same attachments, so their files must survive
      // the truncation that deletes the original row.
      const keepRelPaths = (anchor.payload.attachments ?? []).map((a) => a.relPath);
      await truncateEventsAfter(id, seq - 1, { keepRelPaths });
      appendEvent(id, { type: "user.message", text, attachments: anchor.payload.attachments });
    } else {
      await truncateEventsAfter(id, seq);
    }

    await launchRun(id);
    return c.json({ started: true }, 202);
  })
  // Runs again over the conversation as it stands, keeping everything done so far. Only for a run that stopped in ERROR.
  .post("/sessions/:id/resume", async (c) => {
    const id = c.req.param("id");
    const session = getSession(id);
    if (!session) return c.notFound();
    if (session.status !== "ERROR" || isRunning(id)) {
      return c.json({ error: `cannot resume a session that is ${session.status}` }, 409);
    }
    await launchRun(id);
    return c.json({ started: true }, 202);
  })
  .post("/sessions/:id/stop", (c) => c.json({ stopped: requestStop(c.req.param("id")) }))
  // Summarizes history into one history.compacted event. Only between runs (IDLE or FINISHED);
  // [agent].auto_compact governs compaction inside a run, not this route.
  .post("/sessions/:id/compact", async (c) => {
    const id = c.req.param("id");
    const session = getSession(id);
    if (!session) return c.notFound();
    if (session.status !== "IDLE" && session.status !== "FINISHED") {
      return c.json({ error: `cannot compact while session is ${session.status}` }, 409);
    }
    // Same registry as startRun: a run and a compact exclude each other. No await between the
    // check and the register, so two callers cannot both pass.
    if (isRunning(id)) {
      return c.json({ error: "a run or compaction is already active for this session" }, 409);
    }
    const controller = registerRun(id);
    const signal = AbortSignal.any([c.req.raw.signal, controller.signal]);

    try {
      const result = await compactSession(id, session.provider, session.model, signal, session.reasoningEffort ?? undefined);
      if (!result) return c.json({ error: "nothing new to compact" }, 400);
      return c.json(result);
    } catch (err) {
      return c.json({ error: errorMessage(err) }, 502);
    } finally {
      unregisterRun(id);
    }
  })
  // Answers a blocked-host request raised by the egress proxy; not a tool approval, so the run is untouched.
  .post("/sessions/:id/egress", jsonBody(egressSchema), async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    const { host, decision } = c.req.valid("json");
    const result = await decideEgress(id, host, decision);
    if (result === "no-request") return c.json({ error: "no pending request for that host" }, 404);
    if (result === "already-decided") return c.json({ error: "that request was already answered" }, 409);
    return c.json({ ok: true });
  })
  .post("/sessions/:id/approvals/:callId", jsonBody(approvalSchema), async (c) => {
    const id = c.req.param("id");
    const callId = c.req.param("callId");
    const { approved } = c.req.valid("json");
    if (!getSession(id)) return c.notFound();
    const tools = await currentTools();
    decideApproval(id, { callId, approved }, { tools, checkPermission }).catch((err) =>
      console.error("resume error:", err)
    );
    return c.json({ accepted: true }, 202);
  });
