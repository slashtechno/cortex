// Memory: a project's notes with the share every task loads, adding, keeping a suggestion and deleting one.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { fail } from "./fail.ts";
import { HOME_PROJECT } from "../store/index.ts";

// Undo after a delete sends the note's origin, source and whether it was kept back.
const Add = z.object({
  projectId: z.string().min(1),
  kind: z.enum(["instruction", "fact"]),
  text: z.string().max(2000),
  origin: z.enum(["user", "agent"]).default("user"),
  kept: z.boolean().default(true),
  sourceTaskId: z.string().nullish(),
  sourceSeq: z.number().int().nullish(),
});

export function memoryRoutes(o: ApiDeps) {
  const { notes, store } = o;
  const app = new Hono();

  app.get("/memory", async (c) => {
    const projectId = c.req.query("project") || HOME_PROJECT;
    if (!store.project(projectId)) return c.json({ error: "No such project" }, 404);
    return c.json(notes.state(projectId));
  });
  app.post("/notes", async (c) => {
    const b = await body(c, Add);
    if (b instanceof Response) return b;
    try {
      notes.create(b);
      return c.json(notes.state(b.projectId), 201);
    } catch (e) {
      return fail(c, e);
    }
  });
  // Keeps the named suggestions; `projectId` is the scope the page shows.
  app.post("/notes/keep", async (c) => {
    const b = await body(c, z.object({ projectId: z.string().min(1), ids: z.array(z.string()).min(1) }));
    if (b instanceof Response) return b;
    if (!store.project(b.projectId)) return c.json({ error: "No such project" }, 404);
    notes.keep(b.ids);
    return c.json(notes.state(b.projectId));
  });
  app.delete("/notes/:id", async (c) => {
    const n = store.note(c.req.param("id"));
    if (!n) return c.json({ error: "No such note" }, 404);
    notes.remove(n.id);
    return c.json(notes.state(n.projectId));
  });
  return app;
}
