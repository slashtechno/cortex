import { Hono } from "hono";
import { z } from "zod";
import { createJob, listJobs, updateJob, deleteJob } from "../scheduler/jobs.ts";
import { jsonBody } from "./validate.ts";

const createJobSchema = z.object({
  name: z.string(),
  cron: z.string(),
  goal: z.string(),
  provider: z.string().optional(),
  model: z.string().optional(),
});

const updateJobSchema = z.object({
  enabled: z.boolean().optional(),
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
  .post("/jobs", jsonBody(createJobSchema), async (c) => {
    const body = c.req.valid("json");
    try {
      return c.json(createJob(body));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  .patch("/jobs/:id", jsonBody(updateJobSchema), async (c) => {
    const body = c.req.valid("json");
    try {
      if (Object.keys(body).length > 0) updateJob(c.req.param("id"), body);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })
  .delete("/jobs/:id", (c) => {
    deleteJob(c.req.param("id"));
    return c.json({ ok: true });
  });
