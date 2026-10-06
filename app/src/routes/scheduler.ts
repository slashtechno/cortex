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
import { jsonBody, badRequest } from "./validate.ts";
import { listSessions } from "../db/sessions.ts";
import { deleteSession } from "../sessions/lifecycle.ts";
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
  // Tool names a run may use; omitted or null means every tool.
  allowedTools: z.array(z.string()).optional(),
});

const updateJobSchema = z.object({
  name: z.string().optional(),
  cron: z.string().optional(),
  goal: z.string().optional(),
  provider: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  reasoningEffort: z.string().nullable().optional(),
  allowedTools: z.array(z.string()).nullable().optional(),
});

const batchDecideSchema = z.object({ approved: z.boolean() });

// The latest approval.requested event in a session, found server-side so the batch endpoints
// need not ship whole event logs to the browser.
function latestPendingApproval(sessionId: string) {
  const events = getSnapshot(sessionId);
  for (let i = events.length - 1; i >= 0; i--) {
    const payload = events[i]!.payload;
    if (payload.type === "approval.requested") return payload;
  }
  return null;
}

export const schedulerRoutes = new Hono()
  .get("/jobs", (c) => c.json(listJobs()))
  // A human filling in this form is the approval, so the job lands 'approved'. Only the agent's
  // propose_scheduled_task lands 'proposed'.
  .post("/jobs", jsonBody(createJobSchema), async (c) => {
    const body = c.req.valid("json");
    try {
      return c.json(createApprovedJob(body));
    } catch (err) {
      return badRequest(c, err);
    }
  })
  // A pending proposal is not editable: approve or reject it.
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
      return badRequest(c, err);
    }
  })
  .post("/jobs/:id/approve", (c) => {
    try {
      return c.json(approveJob(c.req.param("id")));
    } catch (err) {
      return badRequest(c, err);
    }
  })
  // Rejects a pending proposal or permanently deletes a deactivated job. An approved job must be deactivated first.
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
      return badRequest(c, err);
    }
  })
  .post("/jobs/:id/deactivate", (c) => {
    try {
      return c.json(deactivateJob(c.req.param("id")));
    } catch (err) {
      return badRequest(c, err);
    }
  })
  .post("/jobs/:id/reactivate", (c) => {
    try {
      return c.json(reactivateJob(c.req.param("id")));
    } catch (err) {
      return badRequest(c, err);
    }
  })
  // Runs an approved job now, outside its schedule, and returns the new session id; the run
  // streams over SSE like any other.
  .post("/jobs/:id/run", async (c) => {
    try {
      const sessionId = await triggerJob(c.req.param("id"), {
        tools: async () => (await assembleTools()).tools,
        checkPermission,
      });
      return c.json({ sessionId }, 202);
    } catch (err) {
      return badRequest(c, err);
    }
  })
  // Pending approvals across this job's sessions, one entry per waiting session.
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
  // Applies one decision to every pending approval of this job, each through decideApproval().
  // An alwaysRequiresHuman approval (e.g. a browser takeover) is skipped: it needs a person driving that session.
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
  // Deletes every session this job created, not the job itself; an approved job keeps firing.
  .delete("/jobs/:id/sessions", async (c) => {
    const jobId = c.req.param("id");
    const sessions = listSessions().filter((s) => s.jobId === jobId);
    for (const s of sessions) await deleteSession(s.id);
    return c.json({ deleted: sessions.length });
  });
