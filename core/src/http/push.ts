// Notifications on this device and a test push.
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Device } from "../store/index.ts";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { fail } from "./fail.ts";

const Subscription = z.object({ endpoint: z.string().url().max(2000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(200) }) });

export function pushRoutes(o: ApiDeps, device: (c: Context) => Device | null) {
  const { push } = o;
  const app = new Hono();
  const state = async (c: Context) => {
    const d = device(c)!;
    return c.json(await push.state(d.id));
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
    const r = await push.test(device(c)!.id);
    if (r === "gone") return c.json({ error: "The browser's push service dropped this device. Turn notifications on again." }, 410);
    if (r === "failed") return c.json({ error: "The browser's push service did not take the test. Try again shortly." }, 502);
    return c.body(null, 204);
  });
  return app;
}
