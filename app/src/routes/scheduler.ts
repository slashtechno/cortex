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
import { jsonBody, badRequest } from "./validate.ts";
import { listSessions, setArchived } from "../db/sessions.ts";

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
  mode: z.enum(["strict", "auto"]).optional(),
  projectId: z.string().nullable().optional(),
});

const updateJobSchema = z.object({
  name: z.string().optional(),
  cron: z.string().optional(),
  goal: z.string().optional(),
  provider: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  reasoningEffort: z.string().nullable().optional(),
  allowedTools: z.array(z.string()).nullable().optional(),
  mode: z.enum(["strict", "auto"]).optional(),
  projectId: z.string().nullable().optional(),
});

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
      const sessionId = await triggerJob(c.req.param("id"));
      return c.json({ sessionId }, 202);
    } catch (err) {
      return badRequest(c, err);
    }
  })
  // Archives every chat this job created, not the job itself; an approved job keeps firing.
  .delete("/jobs/:id/sessions", (c) => {
    const jobId = c.req.param("id");
    const sessions = listSessions().filter((s) => s.jobId === jobId && !s.archived);
    for (const s of sessions) setArchived(s.id, true);
    return c.json({ archived: sessions.length });
  });
