import { Hono } from "hono";
import { z } from "zod";
import { jsonBody, errorMessage } from "./validate.ts";
import { createProject, getProject, listProjects, updateProject } from "../projects/projects.ts";
import { deleteProject, projectImpact } from "../sessions/delete.ts";
import { ChatError } from "../sessions/service.ts";
import { getBox } from "../runtime/index.ts";
import { ensureProjectDirs } from "../workspace/layout.ts";

const createSchema = z.object({ name: z.string().min(1) });
const patchSchema = z.object({ name: z.string().optional(), archived: z.boolean().optional() });

export const projectRoutes = new Hono()
  .get("/projects", (c) => c.json(listProjects()))
  .post("/projects", jsonBody(createSchema), async (c) => {
    try {
      const project = createProject(c.req.valid("json").name);
      await ensureProjectDirs(getBox(), project.slug);
      return c.json(project);
    } catch (err) {
      return c.json({ error: errorMessage(err) }, 400);
    }
  })
  .get("/projects/:id/impact", (c) => (getProject(c.req.param("id")) ? c.json(projectImpact(c.req.param("id"))) : c.notFound()))
  .delete("/projects/:id", async (c) => {
    try {
      await deleteProject(c.req.param("id"));
      return c.json({ ok: true });
    } catch (err) {
      return err instanceof ChatError ? c.json({ error: err.message }, err.status) : c.json({ error: errorMessage(err) }, 500);
    }
  })
  // Renaming changes the label only; the folder keeps its name. Archiving hides the project and keeps its chats and files.
  .patch("/projects/:id", jsonBody(patchSchema), (c) => {
    const id = c.req.param("id");
    if (!getProject(id)) return c.notFound();
    try {
      return c.json(updateProject(id, c.req.valid("json")));
    } catch (err) {
      return c.json({ error: errorMessage(err) }, 400);
    }
  });
