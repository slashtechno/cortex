// Secrets: names and uses. Values go in and never come out.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { fail } from "./fail.ts";

const Put = z.object({ name: z.string().max(64), value: z.string().max(20_000) });

export function secretRoutes(o: ApiDeps) {
  const { secrets } = o;
  const app = new Hono();
  app.get("/secrets", (c) => c.json(secrets.list()));
  app.put("/secrets", async (c) => {
    const b = await body(c, Put);
    if (b instanceof Response) return b;
    try {
      secrets.set(b.name.trim(), b.value);
      return c.json(secrets.list());
    } catch (e) {
      return fail(c, e);
    }
  });
  app.delete("/secrets/:id", (c) => (secrets.remove(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "No such secret" }, 404)));
  app.get("/secrets/:id/uses", (c) => c.json(secrets.uses(c.req.param("id"))));
  return app;
}
