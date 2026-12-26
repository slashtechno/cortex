// Apps: the list and lifecycle routes for the UI. Requests to an app never come here; core sends them to the box (http/front.ts).
import { Hono, type Context } from "hono";
import { z } from "zod";
import { cortexAddress } from "../apps/index.ts";
import type { ApiDeps } from "./deps.ts";
import { body, Ids, Move } from "./body.ts";
import { requestProto } from "./peer.ts";

/** The address this browser uses for Cortex. */
export function addressOf(c: Context, o: ApiDeps) {
  return cortexAddress(c.req.header("host") ?? "", requestProto(c, o.sites));
}

export function appRoutes(o: ApiDeps) {
  const app = new Hono();
  const missing = (c: Context) => c.json({ error: "No such app" }, 404);

  app.get("/apps", async (c) => c.json(await o.apps.list(addressOf(c, o))));

  app.post("/apps/:id/start", async (c) => {
    try {
      return (await o.jobs.startApp(c.req.param("id"))) ? c.json(await o.apps.list(addressOf(c, o))) : missing(c);
    } catch (e) {
      return c.json({ error: `The app could not start: ${e instanceof Error ? e.message : e}` }, 502);
    }
  });

  app.post("/apps/:id/stop", async (c) => {
    if (!o.store.job(c.req.param("id"))?.keep) return missing(c);
    await o.jobs.stop(c.req.param("id"), "user");
    return c.json(await o.apps.list(addressOf(c, o)));
  });

  app.post("/apps/bulk", async (c) => {
    const b = await body(c, z.object({ action: z.enum(["stop", "start", "delete"]), ids: Ids }));
    if (b instanceof Response) return b;
    return c.json(await o.jobs.bulkApps(b.action, b.ids));
  });

  app.post("/apps/move", async (c) => {
    const b = await body(c, Move);
    return b instanceof Response ? b : c.json(await o.projects.moveApps(b.ids, b.projectId));
  });

  app.delete("/apps/:id", async (c) => ((await o.jobs.deleteApp(c.req.param("id"), "user")) ? c.body(null, 204) : missing(c)));

  return app;
}
