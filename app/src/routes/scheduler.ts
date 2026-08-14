import { Hono } from "hono";
import { createJob, listJobs, updateJob, deleteJob } from "../scheduler/jobs.ts";

export const schedulerRoutes = new Hono();

schedulerRoutes.get("/jobs", (c) => c.json(listJobs()));

schedulerRoutes.post("/jobs", async (c) => {
  const body = await c.req.json<{ name: string; cron: string; goal: string; provider?: string; model?: string }>();
  try {
    return c.json(createJob(body));
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

schedulerRoutes.patch("/jobs/:id", async (c) => {
  const body = await c.req.json<{
    enabled?: boolean;
    name?: string;
    cron?: string;
    goal?: string;
    provider?: string | null;
    model?: string | null;
    mode?: "basic" | "ask" | "dangerous";
  }>();
  try {
    if (Object.keys(body).length > 0) updateJob(c.req.param("id"), body);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

schedulerRoutes.delete("/jobs/:id", (c) => {
  deleteJob(c.req.param("id"));
  return c.json({ ok: true });
});
