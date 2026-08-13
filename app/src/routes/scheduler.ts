import { Hono } from "hono";
import { createJob, listJobs, setEnabled, deleteJob } from "../scheduler/jobs.ts";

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
  const { enabled } = await c.req.json<{ enabled: boolean }>();
  setEnabled(c.req.param("id"), enabled);
  return c.json({ ok: true });
});

schedulerRoutes.delete("/jobs/:id", (c) => {
  deleteJob(c.req.param("id"));
  return c.json({ ok: true });
});
