// The background commands running now, and one job's log and Stop.
import { Hono } from "hono";
import type { JobSummary } from "@cortex/shared";
import type { ApiDeps } from "./deps.ts";

const LOG_MAX = 256 * 1024;

export function jobRoutes(o: ApiDeps) {
  const app = new Hono();
  const missing = (c: { json: (b: object, s: 404) => Response }) => c.json({ error: "No such job" }, 404);

  app.get("/jobs", (c) => c.json(o.jobs.commands() satisfies JobSummary[]));

  app.get("/jobs/:id/log", async (c) => {
    const from = Number(c.req.query("from") ?? -16_384);
    const max = Math.min(Number(c.req.query("max") ?? 16_384), LOG_MAX);
    if (!Number.isFinite(from) || !Number.isFinite(max) || max <= 0) return c.json({ error: "from and max must be numbers" }, 400);
    try {
      const log = await o.jobs.log(c.req.param("id"), from, max);
      return log ? c.json(log) : missing(c);
    } catch (e) {
      return c.json({ error: `The job's log could not be read: ${e instanceof Error ? e.message : e}` }, 502);
    }
  });

  app.post("/jobs/:id/stop", async (c) => {
    const j = await o.jobs.stop(c.req.param("id"), "user");
    return j ? c.json({ state: j.state }) : missing(c);
  });

  return app;
}
