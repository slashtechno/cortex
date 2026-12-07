// Settings, About; the update banner and its switch.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";

const Check = z.object({ enabled: z.boolean() });

export function aboutRoutes(o: ApiDeps) {
  const app = new Hono();
  app.get("/about", async (c) => c.json(await o.about()));
  app.get("/updates/notice", (c) => c.json(o.updates.notice()));
  app.post("/updates/dismiss", (c) => (o.updates.dismiss(), c.body(null, 204)));
  app.put("/updates/check", async (c) => {
    const b = await body(c, Check);
    if (b instanceof Response) return b;
    o.updates.setEnabled(b.enabled);
    if (b.enabled) await o.updates.tick().catch(() => {});
    return c.json(await o.about());
  });
  return app;
}
