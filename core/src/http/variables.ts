// Environment variables: names and where they are available. Values go in and never come out.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body, ProjectIds } from "./body.ts";

const Put = z.object({ name: z.string().max(64), value: z.string().max(20_000) });

export function variableRoutes(o: ApiDeps) {
  const { variables } = o;
  const app = new Hono();
  const missing = { error: "No such variable" };
  app.get("/variables", (c) => c.json(variables.list()));
  app.put("/variables", async (c) => {
    const b = await body(c, Put);
    if (b instanceof Response) return b;
    variables.set(b.name.trim(), b.value);
    return c.json(variables.list());
  });
  app.put("/variables/:id/projects", async (c) => {
    const b = await body(c, ProjectIds);
    if (b instanceof Response) return b;
    const id = c.req.param("id");
    if (!variables.list().some((v) => v.id === id)) return c.json(missing, 404);
    variables.setProjects(id, b.projectIds);
    return c.json(variables.list());
  });
  app.delete("/variables/:id", (c) => (variables.remove(c.req.param("id")) ? c.body(null, 204) : c.json(missing, 404)));
  return app;
}
