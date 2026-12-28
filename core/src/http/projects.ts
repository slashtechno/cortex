// Projects: list, create and rename; and one delete for any projects and tasks together, with what it would remove.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body, Ids } from "./body.ts";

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

const Named = z.object({ projects: Ids.optional(), tasks: Ids.optional() });

export function projectRoutes(o: ApiDeps) {
  const app = new Hono();
  app.get("/projects", (c) => c.json(o.store.projects()));

  app.post("/projects", async (c) => {
    const b = await body(c, Name);
    if (b instanceof Response) return b;
    return c.json(await o.projects.create(b.name), 201);
  });

  app.patch("/projects/:id", async (c) => {
    const b = await body(c, Patch);
    if (b instanceof Response) return b;
    const id = c.req.param("id");
    if (!o.store.project(id)) return c.json({ error: "No such project" }, 404);
    if (b.model && !o.store.provider(b.model.providerId)) return c.json({ error: "No such provider" }, 404);
    // First, since only a name can still be refused.
    if (b.name !== undefined) o.projects.rename(id, b.name);
    if (b.mode) o.store.setProjectMode(id, b.mode);
    if (b.model !== undefined) o.store.setProjectModel(id, b.model);
    return c.json(o.store.project(id));
  });

  app.post("/delete/impact", async (c) => {
    const b = await body(c, Named);
    return b instanceof Response ? b : c.json(await o.lifecycle.impact(b));
  });

  app.post("/delete", async (c) => {
    const b = await body(c, Named.extend({ deleteMemories: z.boolean().optional() }));
    if (b instanceof Response) return b;
    await o.lifecycle.delete(b, b);
    return c.body(null, 204);
  });

  return app;
}
