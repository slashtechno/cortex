// Projects: list, create, rename, delete, and what a delete would remove.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { fail } from "./fail.ts";

const Name = z.object({ name: z.string().max(200) });
const Patch = z.object({
  name: z.string().max(200).optional(),
  mode: z.enum(["strict", "auto"]).optional(),
  /** The default model for the project's new tasks; null follows the default model. */
  model: z
    .object({ providerId: z.string().min(1), model: z.string().min(1).max(300) })
    .nullable()
    .optional(),
});

export function projectRoutes(o: ApiDeps) {
  const app = new Hono();
  app.get("/projects", (c) => c.json(o.store.projects()));

  app.post("/projects", async (c) => {
    const b = await body(c, Name);
    if (b instanceof Response) return b;
    try {
      return c.json(await o.projects.create(b.name), 201);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.patch("/projects/:id", async (c) => {
    const b = await body(c, Patch);
    if (b instanceof Response) return b;
    try {
      const id = c.req.param("id");
      if (b.mode || b.model !== undefined) {
        if (!o.store.project(id)) return c.json({ error: "No such project" }, 404);
        if (b.model && !o.store.provider(b.model.providerId)) return c.json({ error: "No such provider" }, 404);
        if (b.mode) o.store.setProjectMode(id, b.mode);
        if (b.model !== undefined) o.store.setProjectModel(id, b.model);
      }
      return c.json(b.name !== undefined ? o.projects.rename(id, b.name) : o.store.project(id));
    } catch (e) {
      return fail(c, e);
    }
  });

  app.get("/projects/:id/impact", async (c) => (o.store.project(c.req.param("id")) ? c.json(await o.lifecycle.projectImpact(c.req.param("id"))) : c.json({ error: "No such project" }, 404)));

  app.delete("/projects/:id", async (c) => {
    try {
      return (await o.projects.delete(c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "No such project" }, 404);
    } catch (e) {
      return fail(c, e);
    }
  });

  return app;
}
