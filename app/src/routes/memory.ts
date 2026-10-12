import { Hono } from "hono";
import { z } from "zod";
import { addMemory, listMemory, removeMemory } from "../memory/memory.ts";
import { badRequest, jsonBody } from "./validate.ts";

const addSchema = z.object({ text: z.string().min(1), project: z.string().optional() });

// The notes the agent saved, for Settings. The agent changes them through its own tools.
export const memoryRoutes = new Hono()
  .get("/memory", (c) => c.json(listMemory()))
  .post("/memory", jsonBody(addSchema), (c) => {
    try {
      const { text, project } = c.req.valid("json");
      return c.json(addMemory(text, project));
    } catch (err) {
      return badRequest(c, err);
    }
  })
  .delete("/memory/:id", (c) => (removeMemory(Number(c.req.param("id"))) ? c.json({ ok: true }) : c.notFound()));
