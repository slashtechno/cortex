// The time zone schedules, Home's times and the agent's clock use: which one, and choosing one.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { fail } from "./fail.ts";

const Zone = z.object({ timeZone: z.string().min(1).max(100) });

export function timeZoneRoutes(o: ApiDeps) {
  const { settings, schedules } = o;
  const app = new Hono();
  app.get("/settings/timezone", (c) => c.json(settings.zoneState()));
  app.put("/settings/timezone", async (c) => {
    const b = await body(c, Zone);
    if (b instanceof Response) return b;
    try {
      settings.setTimeZone(b.timeZone);
    } catch (e) {
      return fail(c, e);
    }
    schedules.rezone();
    return c.json(settings.zoneState());
  });
  return app;
}
