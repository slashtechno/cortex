// Notifications on this device, a test push, quiet hours and the time zone schedules use.
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Device } from "../store/index.ts";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { fail } from "./fail.ts";

const Subscription = z.object({ endpoint: z.string().url().max(2000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(200) }) });
const Quiet = z.object({ quiet: z.object({ start: z.string(), end: z.string() }).nullable(), timeZone: z.string().max(100).optional() });
const Zone = z.object({ timeZone: z.string().max(100) });

export function pushRoutes(o: ApiDeps, device: (c: Context) => Device | null) {
  const { push, settings } = o;
  const app = new Hono();
  const state = async (c: Context) => {
    const d = device(c)!;
    return c.json({ ...(await push.state(d.id)), quiet: settings.quiet(), timeZone: settings.savedTimeZone() });
  };

  app.get("/push", state);
  app.put("/push", async (c) => {
    const b = await body(c, Subscription);
    if (b instanceof Response) return b;
    try {
      await push.subscribe(device(c)!.id, b);
    } catch (e) {
      return fail(c, e);
    }
    return state(c);
  });
  app.delete("/push", async (c) => {
    push.unsubscribe(device(c)!.id);
    return state(c);
  });
  app.post("/push/test", async (c) => {
    if (!o.store.devicePush(device(c)!.id)) return c.json({ error: "Turn on notifications on this device first." }, 409);
    await push.test(device(c)!.id);
    return c.body(null, 204);
  });
  // Saving quiet hours also saves the zone they are in.
  app.put("/settings/quiet", async (c) => {
    const b = await body(c, Quiet);
    if (b instanceof Response) return b;
    try {
      if (b.timeZone) settings.setTimeZone(b.timeZone);
      settings.setQuiet(b.quiet);
      return state(c);
    } catch (e) {
      return fail(c, e);
    }
  });
  app.put("/settings/timezone", async (c) => {
    const b = await body(c, Zone);
    if (b instanceof Response) return b;
    try {
      settings.setTimeZone(b.timeZone);
      return state(c);
    } catch (e) {
      return fail(c, e);
    }
  });
  return app;
}
