// Apps: the list, mark and lifecycle routes for the UI. Requests to an app never come here; core sends them to the box (http/front.ts).
import { Hono, type Context } from "hono";
import { z } from "zod";
import { cortexAddress } from "../apps/index.ts";
import { AppRefused } from "../jobs/index.ts";
import type { ApiDeps } from "./deps.ts";
import { body, Ids } from "./body.ts";
import { requestProto } from "./peer.ts";

const Mark = z.object({ name: z.string().min(1).max(40), port: z.number().int() });

/** The address this browser uses for Cortex. */
export async function addressOf(c: Context, o: ApiDeps) {
  return cortexAddress(c.req.header("host") ?? "", requestProto(c, o.sites));
}

export function appRoutes(o: ApiDeps) {
  const app = new Hono();
  const refuse = (c: Context, e: unknown) => {
    if (e instanceof AppRefused) return c.json({ error: e.message }, 400);
    throw e;
  };
  const missing = (c: Context) => c.json({ error: "No such app" }, 404);

  app.get("/apps", async (c) => c.json(await o.apps.list(await addressOf(c, o))));

  // "Keep as app" on a running job's port in Tasks.
  app.post("/jobs/:id/app", async (c) => {
    const b = await body(c, Mark);
    if (b instanceof Response) return b;
    if (!o.store.job(c.req.param("id"))) return c.json({ error: "No such job" }, 404);
    try {
      o.jobs.keep(c.req.param("id"), b);
    } catch (e) {
      return refuse(c, e);
    }
    return c.json(await o.apps.list(await addressOf(c, o)));
  });

  app.post("/apps/:id/start", async (c) => {
    try {
      return (await o.jobs.startApp(c.req.param("id"))) ? c.json(await o.apps.list(await addressOf(c, o))) : missing(c);
    } catch (e) {
      return c.json({ error: `The app could not start: ${e instanceof Error ? e.message : e}` }, 502);
    }
  });

  app.post("/apps/:id/stop", async (c) => {
    if (!o.store.job(c.req.param("id"))?.keep) return missing(c);
    await o.jobs.stop(c.req.param("id"), "user");
    return c.json(await o.apps.list(await addressOf(c, o)));
  });

  app.post("/apps/bulk", async (c) => {
    const b = await body(c, z.object({ action: z.enum(["stop", "start", "delete"]), ids: Ids }));
    if (b instanceof Response) return b;
    return c.json(await o.jobs.bulkApps(b.action, b.ids));
  });

  app.delete("/apps/:id", async (c) => ((await o.jobs.deleteApp(c.req.param("id"))) ? c.body(null, 204) : missing(c)));

  return app;
}
