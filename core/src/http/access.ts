// Settings, Access: how Cortex and its apps are reached from this browser, the app URL pattern and the Tailscale sidecar.
import { Hono } from "hono";
import { z } from "zod";
import { AccessRefused } from "../access/index.ts";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { addressOf } from "./apps.ts";

const Pattern = z.object({ pattern: z.string().max(300).nullable() });
const Mode = z.object({ mode: z.enum(["off", "serve", "funnel"]) });

export function accessRoutes(o: ApiDeps) {
  const app = new Hono();

  app.get("/access", async (c) => {
    const cortex = await addressOf(c, o);
    return cortex ? c.json(await o.access.state(cortex)) : c.json({ error: "The request names no host." }, 400);
  });

  app.put("/access/pattern", async (c) => {
    const b = await body(c, Pattern);
    if (b instanceof Response) return b;
    try {
      o.access.setPattern(b.pattern);
    } catch (e) {
      if (e instanceof AccessRefused) return c.json({ error: e.message, field: "pattern" }, 400);
      throw e;
    }
    return c.json(await o.access.state((await addressOf(c, o))!));
  });

  app.put("/access/tailscale", async (c) => {
    const b = await body(c, Mode);
    if (b instanceof Response) return b;
    try {
      await o.access.setTailscale(b.mode);
    } catch (e) {
      if (e instanceof AccessRefused) return c.json({ error: e.message }, 409);
      throw e;
    }
    return c.json(await o.access.state((await addressOf(c, o))!));
  });

  return app;
}
