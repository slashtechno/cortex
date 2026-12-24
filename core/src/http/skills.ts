// Skills in Settings: list, read, create, edit and delete, turn built-in ones on or off, and keep or drop what tasks suggest. The user's own changes need no approval.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";

const Text = z.object({ text: z.string() });
const Enabled = z.object({ enabled: z.boolean() });
// The suggestion as the user read it.
const Seen = z.object({ text: z.string(), files: z.record(z.string(), z.string()) });

export function skillRoutes(o: Pick<ApiDeps, "skills" | "skillSuggestions" | "builtinSkills">) {
  const { skills, skillSuggestions: suggested, builtinSkills: builtin } = o;
  const app = new Hono();
  app.get("/skills", async (c) => c.json(await skills.summaries()));
  app.get("/builtin-skills", async (c) => c.json(await builtin.list()));
  app.put("/builtin-skills/:name", async (c) => {
    const b = await body(c, Enabled);
    if (b instanceof Response) return b;
    builtin.set(c.req.param("name"), b.enabled);
    return c.json(await builtin.list());
  });
  // Not under /skills/:name, where a skill may be named "suggestions".
  app.get("/skill-suggestions", async (c) => c.json(await suggested.list()));
  app.post("/skill-suggestions/:name/keep", async (c) => {
    const b = await body(c, Seen);
    if (b instanceof Response) return b;
    await suggested.keep(c.req.param("name"), b);
    return c.body(null, 204);
  });
  app.delete("/skill-suggestions/:name", async (c) => {
    suggested.discard(c.req.param("name"));
    return c.body(null, 204);
  });
  app.get("/skills/:name", async (c) => {
    const s = await skills.read(c.req.param("name"));
    return s ? c.json(s) : c.json({ error: "No such skill." }, 404);
  });
  app.post("/skills", async (c) => {
    const b = await body(c, Text);
    if (b instanceof Response) return b;
    return c.json(await skills.create(b.text), 201);
  });
  app.put("/skills/:name", async (c) => {
    const b = await body(c, Text);
    if (b instanceof Response) return b;
    return c.json(await skills.update(c.req.param("name"), b.text));
  });
  app.delete("/skills/:name", async (c) => {
    await skills.remove(c.req.param("name"));
    return c.body(null, 204);
  });
  return app;
}
