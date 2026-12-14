// Skills in Settings: list, read, create, edit and delete. The user's own changes need no approval.
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { SkillRefused } from "../ports/skills.ts";
import { body } from "./body.ts";

const Text = z.object({ text: z.string() });
const Edit = z.object({ text: z.string(), base: z.string().optional() });

const refused = (c: Context, e: unknown) => {
  if (e instanceof SkillRefused) return c.json({ error: e.message }, e.status);
  throw e;
};

export function skillRoutes(o: Pick<ApiDeps, "skills">) {
  const { skills } = o;
  const app = new Hono();
  app.get("/skills", async (c) => c.json(await skills.summaries()));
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
    const b = await body(c, Edit);
    if (b instanceof Response) return b;
    try {
      return c.json(await skills.update(c.req.param("name"), b.text, b.base));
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
