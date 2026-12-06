// The settings the UI edits: limits for background work and Trash retention.
import { Hono } from "hono";
import type { z } from "zod";
import { Settings } from "../settings/index.ts";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";

const Patch = Settings.omit({ sessionDays: true }).partial();

export function settingsRoutes(o: ApiDeps) {
  const app = new Hono();
  app.get("/settings", (c) => c.json(o.settings.state()));
  app.patch("/settings", async (c) => {
    const b = await body(c, Patch as z.ZodType<z.infer<typeof Patch>>);
    if (b instanceof Response) return b;
    return c.json(o.settings.update(b));
  });
  return app;
}
