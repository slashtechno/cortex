import { Hono } from "hono";
import { z } from "zod";
import {
  listJobs,
  getJob,
  createApprovedJob,
  updateJob,
  approveJob,
  rejectProposedJob,
  deactivateJob,
  reactivateJob,
  deleteDeactivatedJob,
} from "../scheduler/jobs.ts";
import { triggerJob } from "../scheduler/tick.ts";
import { assembleTools, currentTools } from "../tools/index.ts";
import { checkPermission } from "../permissions/tiers.ts";
import { jsonBody } from "./validate.ts";
import { listSessions, deleteSession } from "../db/sessions.ts";
import { getSnapshot } from "../db/events.ts";
import { decideApproval } from "../run/resume.ts";

const createJobSchema = z.object({
  name: z.string(),
  cron: z.string(),
  goal: z.string(),
  provider: z.string().optional(),
  model: z.string().optional(),
  reasoningEffort: z.string().optional(),
  runOnce: z.boolean().optional(),
});

const updateJobSchema = z.object({
  name: z.string().optional(),
  cron: z.string().optional(),
  goal: z.string().optional(),
  provider: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  reasoningEffort: z.string().nullable().optional(),
});

const batchDecideSchema = z.object({ approved: z.boolean() });

// The latest approval.requested event in a session's snapshot — same lookup chat.tsx's
// pendingApproval does client-side, done here server-side so the batch-approval endpoints
// below don't need to ship every session's full event log to the browser just to find one event.
function latestPendingApproval(sessionId: string) {
  const events = getSnapshot(sessionId);
  for (let i = events.length - 1; i >= 0; i--) {
    const payload = events[i]!.payload;
    if (payload.type === "approval.requested") return payload;
  }
  return null;
}

// Chained (not `x.get(...)` statements) — Hono's RPC client only infers
// types for routes registered in one continuous expression like this.
export const schedulerRoutes = new Hono()
  .get("/jobs", (c) => c.json(listJobs()))
  // A human filling in this form IS the approval — lands 'approved' directly, same zero-friction
  // creation as before. Only propose_scheduled_task (the agent tool) lands 'proposed'.
  .post("/jobs", jsonBody(createJobSchema), async (c) => {
    const body = c.req.valid("json");
    try {
      return c.json(createApprovedJob(body));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  // A still-pending proposal isn't editable — reject it and create the one you actually want
  // instead (one less review-state to reason about; see jobs.ts's module comment).
  .patch("/jobs/:id", jsonBody(updateJobSchema), async (c) => {
    const id = c.req.param("id");
    const job = getJob(id);
    if (!job) return c.notFound();
    if (job.status === "proposed") {
      return c.json({ error: "This task is still a pending proposal — approve or reject it, don't edit it." }, 400);
    }
    const body = c.req.valid("json");
    try {
      if (Object.keys(body).length > 0) updateJob(id, body);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  .post("/jobs/:id/approve", (c) => {
    try {
      return c.json(approveJob(c.req.param("id")));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  // Rejects a pending proposal, or permanently deletes a job already deactivated — an approved
  // job has to be deactivated first (see deleteDeactivatedJob).
  .delete("/jobs/:id", (c) => {
    const id = c.req.param("id");
    const job = getJob(id);
    if (!job) return c.notFound();
    try {
      if (job.status === "proposed") rejectProposedJob(id);
      else if (job.status === "deactivated") deleteDeactivatedJob(id);
      else return c.json({ error: "This task is approved and live — deactivate it before deleting." }, 400);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  .post("/jobs/:id/deactivate", (c) => {
    try {
      return c.json(deactivateJob(c.req.param("id")));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  .post("/jobs/:id/reactivate", (c) => {
    try {
      return c.json(reactivateJob(c.req.param("id")));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  // Runs an approved job immediately, outside its cron schedule — same startRun() the tick uses.
  // Returns the new session id right away; the run itself streams over SSE like any other
  // session. Refuses a still-pending proposal (triggerJob checks status itself).
  .post("/jobs/:id/run", async (c) => {
    try {
      const sessionId = await triggerJob(c.req.param("id"), {
        tools: async () => (await assembleTools()).tools,
        checkPermission,
      });
      return c.json({ sessionId }, 202);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  // Every session belonging to this job that's currently paused for approval, one entry per
  // pending approval.requested event — lets the sidebar's job group show a single reviewable
  // list instead of the user opening N chats one at a time.
  .get("/jobs/:id/approvals", (c) => {
    const jobId = c.req.param("id");
    const sessions = listSessions().filter((s) => s.jobId === jobId && s.status === "WAITING_FOR_CONFIRMATION");
    const approvals = sessions
      .map((s) => {
        const approval = latestPendingApproval(s.id);
        if (!approval) return null;
        return {
          sessionId: s.id,
          sessionTitle: s.title,
          callId: approval.callId,
          toolName: approval.toolName,
          args: approval.args,
          reason: approval.reason,
          alwaysRequiresHuman: approval.alwaysRequiresHuman ?? false,
        };
      })
      .filter((a): a is NonNullable<typeof a> => a !== null);
    return c.json(approvals);
  })
  // Applies the same decision to every currently-pending approval for this job in one call —
  // each session still resolves through the ordinary decideApproval() path (own callId, own
  // approval.decided event), just fired for all of them instead of one at a time. An
  // alwaysRequiresHuman approval (e.g. a browser takeover) is skipped here regardless of what the
  // caller asked for — it needs a human actually driving that session, not a bulk yes/no, and the
  // client-side "excluded from bulk decisions" framing in BatchApprovalDialog is only true if the
  // server enforces the same exclusion.
  .post("/jobs/:id/approvals/decide", jsonBody(batchDecideSchema), async (c) => {
    const jobId = c.req.param("id");
    const { approved } = c.req.valid("json");
    const sessions = listSessions().filter((s) => s.jobId === jobId && s.status === "WAITING_FOR_CONFIRMATION");
    const tools = await currentTools();
    let decided = 0;
    for (const s of sessions) {
      const approval = latestPendingApproval(s.id);
      if (!approval || approval.alwaysRequiresHuman) continue;
      decided++;
      decideApproval(s.id, { callId: approval.callId, approved }, { tools, checkPermission }).catch((err) =>
        console.error("batch resume error:", err)
      );
    }
    return c.json({ decided }, 202);
  })
  // Deletes every session this job has ever created — the group's own "delete" action from the
  // sidebar. Deletes only the sessions/chats, not the job itself: the job (if still approved)
  // keeps running and will simply create fresh sessions on its next scheduled fire. Same
  // deleteSession() each individual chat's own delete button calls, just looped — no separate
  // bulk-delete code path to keep in sync with single-session delete's own cleanup (events,
  // processes, session-data dir, sandbox teardown; see db/sessions.ts).
  .delete("/jobs/:id/sessions", async (c) => {
    const jobId = c.req.param("id");
    const sessions = listSessions().filter((s) => s.jobId === jobId);
    for (const s of sessions) await deleteSession(s.id);
    return c.json({ deleted: sessions.length });
  });
