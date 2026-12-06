// Activity (live runs, jobs, ports, recent runs) and one job's log and Stop.
import { Hono } from "hono";
import { z } from "zod";
import type { Activity } from "@cortex/shared";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { addressOf } from "./apps.ts";

const Seen = z.object({ cursor: z.number().int().min(0) });
const LOG_MAX = 256 * 1024;

export function jobRoutes(o: ApiDeps) {
  const app = new Hono();
  const missing = (c: { json: (b: object, s: 404) => Response }) => c.json({ error: "No such job" }, 404);

  app.get("/activity", async (c) => {
    const [a, cortex] = [await o.jobs.activity(), await addressOf(c, o)];
    return c.json({ ...a, listeners: a.listeners.map((l) => ({ ...l, url: o.apps.urlFor(cortex, l.port) })) } satisfies Activity);
  });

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

  app.post("/jobs/:id/seen", async (c) => {
    if (!o.store.job(c.req.param("id"))) return missing(c);
    const b = await body(c, Seen);
    if (b instanceof Response) return b;
    o.jobs.seen(c.req.param("id"), b.cursor);
    return c.body(null, 204);
  });

  return app;
}
