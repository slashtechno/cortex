// A project's memories with the share every task loads; adding, editing, keeping, moving and deleting them.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body, Ids, Move } from "./body.ts";
import { UNCATEGORIZED } from "../store/index.ts";

const Edit = z.object({ kind: z.enum(["instruction", "fact"]), text: z.string().max(2000) });
const Add = Edit.extend({ projectId: z.string().min(1) });

export function memoryRoutes(o: ApiDeps) {
  const { memories, store } = o;
  const app = new Hono();

  app.get("/memories", async (c) => {
    const projectId = c.req.query("project") || UNCATEGORIZED;
    if (!store.project(projectId)) return c.json({ error: "No such project" }, 404);
    return c.json(memories.state(projectId));
  });
  app.post("/memories", async (c) => {
    const b = await body(c, Add);
    if (b instanceof Response) return b;
    memories.create({ ...b, origin: "user", kept: true });
    return c.json(memories.state(b.projectId), 201);
  });
  app.post("/memories/bulk", async (c) => {
    const b = await body(c, z.object({ action: z.enum(["keep", "delete"]), ids: Ids }));
    return b instanceof Response ? b : c.json({ count: memories.bulk(b.action, b.ids) });
  });
  app.post("/memories/move", async (c) => {
    const b = await body(c, Move);
    return b instanceof Response ? b : c.json(memories.move(b.ids, b.projectId));
  });
  app.patch("/memories/:id", async (c) => {
    const n = store.memory(c.req.param("id"));
    if (!n) return c.json({ error: "No such memory" }, 404);
    const b = await body(c, Edit.extend({ projectId: z.string().min(1).optional() }));
    if (b instanceof Response) return b;
    memories.edit(n, b);
    return c.json(memories.state(n.projectId));
  });
  app.delete("/memories/:id", async (c) => {
    const n = store.memory(c.req.param("id"));
    if (!n) return c.json({ error: "No such memory" }, 404);
    memories.remove(n.id);
    return c.json(memories.state(n.projectId));
  });
  return app;
}
