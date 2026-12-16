// Skills in Settings: list, read, create, edit and delete, and keep or drop what tasks suggest. The user's own changes need no approval.
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { SkillRefused } from "../ports/skills.ts";
import { body } from "./body.ts";

const Text = z.object({ text: z.string() });
// The suggestion as the user read it.
const Seen = z.object({ text: z.string(), files: z.record(z.string(), z.string()) });

const refused = (c: Context, e: unknown) => {
  if (e instanceof SkillRefused) return c.json({ error: e.message }, e.status);
  throw e;
};

export function skillRoutes(o: Pick<ApiDeps, "skills" | "skillSuggestions">) {
  const { skills, skillSuggestions: suggested } = o;
  const app = new Hono();
  app.get("/skills", async (c) => c.json(await skills.summaries()));
  // Not under /skills/:name, where a skill may be named "suggestions".
  app.get("/skill-suggestions", async (c) => c.json(await suggested.list()));
  app.post("/skill-suggestions/:name/keep", async (c) => {
    const b = await body(c, Seen);
    if (b instanceof Response) return b;
    try {
      await suggested.keep(c.req.param("name"), b);
      return c.body(null, 204);
    } catch (e) {
      return refused(c, e);
    }
  });
  app.delete("/skill-suggestions/:name", async (c) => {
    try {
      suggested.discard(c.req.param("name"));
      return c.body(null, 204);
    } catch (e) {
      return refused(c, e);
    }
  });
  app.get("/skills/:name", async (c) => {
    try {
      const s = await skills.read(c.req.param("name"));
      return s ? c.json(s) : c.json({ error: "No such skill." }, 404);
    } catch (e) {
      return refused(c, e);
    }
  });
  app.post("/skills", async (c) => {
    const b = await body(c, Text);
    if (b instanceof Response) return b;
    try {
      return c.json(await skills.create(b.text), 201);
    } catch (e) {
      return refused(c, e);
    }
  });
  app.put("/skills/:name", async (c) => {
    const b = await body(c, Text);
    if (b instanceof Response) return b;
    try {
      return c.json(await skills.update(c.req.param("name"), b.text));
    } catch (e) {
      return refused(c, e);
    }
  });
  app.delete("/skills/:name", async (c) => {
    try {
      await skills.remove(c.req.param("name"));
      return c.body(null, 204);
    } catch (e) {
      return refused(c, e);
    }
  });
  return app;
}
