// Memory: a project's notes with the share every task loads, adding a note, archive, restore and delete.
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { fail } from "./fail.ts";

const Add = z.object({ projectId: z.string().min(1), kind: z.enum(["instruction", "fact"]), text: z.string().max(2000) });

export function memoryRoutes(o: ApiDeps) {
  const { notes, store } = o;
  const app = new Hono();
  // The budget is measured against the default model's window, which new tasks use.
  const window = () => o.models.contextWindow({ providerId: null, model: "" });

  app.get("/memory", async (c) => {
    const projectId = c.req.query("project") || "p_home";
    if (!store.project(projectId)) return c.json({ error: "No such project" }, 404);
    return c.json(notes.state(projectId, await window()));
  });
  app.post("/notes", async (c) => {
    const b = await body(c, Add);
    if (b instanceof Response) return b;
    try {
      notes.create({ ...b, origin: "user" });
      return c.json(notes.state(b.projectId, await window()), 201);
    } catch (e) {
      return fail(c, e);
    }
  });
  const change = (fn: (id: string) => boolean) => async (c: Context) => {
    const n = store.note(c.req.param("id")!);
    if (!n) return c.json({ error: "No such note" }, 404);
    try {
      fn(n.id);
      return c.json(notes.state(n.projectId, await window()));
    } catch (e) {
      return fail(c, e);
    }
  };
  app.post("/notes/:id/archive", change(notes.archive));
  app.post("/notes/:id/restore", change(notes.restore));
  app.delete("/notes/:id", change(notes.remove));
  return app;
}
