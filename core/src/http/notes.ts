// A project's notes with the share every task loads; adding, editing, keeping, moving and deleting them.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body, Ids, Move } from "./body.ts";
import { HOME_PROJECT } from "../store/index.ts";

const Edit = z.object({ kind: z.enum(["instruction", "fact"]), text: z.string().max(2000) });
const Add = Edit.extend({ projectId: z.string().min(1) });

export function noteRoutes(o: ApiDeps) {
  const { notes, store } = o;
  const app = new Hono();

  app.get("/notes", async (c) => {
    const projectId = c.req.query("project") || HOME_PROJECT;
    if (!store.project(projectId)) return c.json({ error: "No such project" }, 404);
    return c.json(notes.state(projectId));
  });
  app.post("/notes", async (c) => {
    const b = await body(c, Add);
    if (b instanceof Response) return b;
    notes.create({ ...b, origin: "user", kept: true });
    return c.json(notes.state(b.projectId), 201);
  });
  app.post("/notes/bulk", async (c) => {
    const b = await body(c, z.object({ action: z.enum(["keep", "delete"]), ids: Ids }));
    return b instanceof Response ? b : c.json({ count: notes.bulk(b.action, b.ids) });
  });
  app.post("/notes/move", async (c) => {
    const b = await body(c, Move);
    return b instanceof Response ? b : c.json(notes.move(b.ids, b.projectId));
  });
  app.patch("/notes/:id", async (c) => {
    const n = store.note(c.req.param("id"));
    if (!n) return c.json({ error: "No such note" }, 404);
    const b = await body(c, Edit.extend({ projectId: z.string().min(1).optional() }));
    if (b instanceof Response) return b;
    notes.edit(n, b);
    return c.json(notes.state(n.projectId));
  });
  app.delete("/notes/:id", async (c) => {
    const n = store.note(c.req.param("id"));
    if (!n) return c.json({ error: "No such note" }, 404);
    notes.remove(n.id);
    return c.json(notes.state(n.projectId));
  });
  return app;
}
