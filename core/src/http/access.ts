// Settings, Access: how Cortex and its apps are reached from this browser, and the Tailscale sidecar.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { addressOf } from "./apps.ts";

const Mode = z.object({ mode: z.enum(["off", "serve", "funnel"]) });

export function accessRoutes(o: ApiDeps) {
  const app = new Hono();

  app.get("/access", async (c) => {
    const cortex = addressOf(c, o);
    return cortex ? c.json(await o.access.state(cortex)) : c.json({ error: "The request names no host." }, 400);
  });

  app.put("/access/tailscale", async (c) => {
    const b = await body(c, Mode);
    if (b instanceof Response) return b;
    await o.access.setTailscale(b.mode);
    return c.json(await o.access.state(addressOf(c, o)!));
  });

  return app;
}
