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
import { assembleTools, filterToolsForMode } from "../tools/index.ts";
import { checkPermission } from "../permissions/modes.ts";
import { jsonBody } from "./validate.ts";

const createJobSchema = z.object({
  name: z.string(),
  cron: z.string(),
  goal: z.string(),
  provider: z.string().optional(),
  model: z.string().optional(),
  runOnce: z.boolean().optional(),
});

const updateJobSchema = z.object({
  name: z.string().optional(),
  cron: z.string().optional(),
  goal: z.string().optional(),
  provider: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  mode: z.enum(["basic", "ask", "dangerous"]).optional(),
});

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
        tools: async (mode) => filterToolsForMode((await assembleTools()).tools, mode),
        checkPermission,
      });
      return c.json({ sessionId }, 202);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });
