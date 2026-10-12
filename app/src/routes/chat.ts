import { Hono } from "hono";
import type { MiddlewareHandler } from "hono/types";
import { z } from "zod";
import { jsonBody, badRequest, errorMessage } from "./validate.ts";
import { getSession, listSessions, renameSession, setArchived, setMode, setRealBrowserEnabled, updateSessionSettings } from "../db/sessions.ts";
import { setHeartbeat } from "../db/heartbeat.ts";
import { ChatError, chatDefaults, conversationOf, createChat, moveToProject } from "../sessions/service.ts";
import { deleteChat } from "../sessions/delete.ts";
import { getRuntime } from "../runtime/index.ts";

const titleSchema = z.object({ title: z.string().optional() });
const realBrowserSchema = z.object({ enabled: z.boolean().optional() });
const heartbeatSchema = z.object({ enabled: z.boolean().optional(), intervalMinutes: z.number().optional() });
const modeSchema = z.enum(["strict", "auto"]);
const sessionCreateSchema = z.object({
  provider: z.string().optional(),
  model: z.string().optional(),
  reasoningEffort: z.string().optional(),
  title: z.string().optional(),
  mode: modeSchema.optional(),
  projectId: z.string().nullable().optional(),
});
const sessionSettingsSchema = z.object({
  provider: z.string().optional(),
  model: z.string().optional(),
  reasoningEffort: z.string().nullable().optional(),
  mode: modeSchema.optional(),
});
const archivedSchema = z.object({ archived: z.boolean() });
const projectSchema = z.object({ projectId: z.string().nullable() });

// Session creation takes every field as optional, so a missing, empty or malformed body means "all defaults".
function defaultingJsonBody<T extends z.ZodTypeAny>(
  schema: T
): MiddlewareHandler<any, string, { in: { json: z.input<T> }; out: { json: z.output<T> } }> {
  return async (c, next) => {
    let raw: unknown = {};
    try {
      const text = await c.req.text();
      raw = text ? JSON.parse(text) : {};
    } catch {
      raw = {};
    }
    const parsed = schema.safeParse(raw);
    const value: z.output<T> = parsed.success ? parsed.data : schema.parse({});
    c.req.addValidatedData("json", value as {});
    await next();
  };
}

const failure = (c: any, err: unknown) =>
  err instanceof ChatError ? c.json({ error: err.message }, err.status) : c.json({ error: errorMessage(err) }, 500);

// Chat CRUD and per-chat settings. The chat itself (view, stream, messages) is in view.ts and sessionRuns.ts.
export const chatRoutes = new Hono()
  .get("/sessions", (c) => c.json(listSessions()))
  .patch("/sessions/:id/title", jsonBody(titleSchema), async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    const { title } = c.req.valid("json");
    if (!title?.trim()) return c.json({ error: "title required" }, 400);
    try {
      return c.json(renameSession(id, title));
    } catch (err) {
      return badRequest(c, err);
    }
  })
  // Archiving hides a chat and stops its heartbeat; deleting removes it for good.
  .patch("/sessions/:id/archived", jsonBody(archivedSchema), (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    const { archived } = c.req.valid("json");
    if (archived) setHeartbeat(id, { enabled: false });
    return c.json(setArchived(id, archived));
  })
  .delete("/sessions/:id", async (c) => {
    try {
      await deleteChat(c.req.param("id"));
      return c.json({ ok: true });
    } catch (err) {
      return failure(c, err);
    }
  })
  .put("/sessions/:id/project", jsonBody(projectSchema), async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    try {
      return c.json(await moveToProject(id, c.req.valid("json").projectId));
    } catch (err) {
      return failure(c, err);
    }
  })
  .patch("/sessions/:id/real-browser", jsonBody(realBrowserSchema), async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    const { enabled } = c.req.valid("json");
    if (typeof enabled !== "boolean") return c.json({ error: "enabled (boolean) required" }, 400);
    return c.json(setRealBrowserEnabled(id, enabled));
  })
  .patch("/sessions/:id/heartbeat", jsonBody(heartbeatSchema), async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    const { enabled, intervalMinutes } = c.req.valid("json");
    if (typeof enabled !== "boolean") return c.json({ error: "enabled (boolean) required" }, 400);
    try {
      return c.json(setHeartbeat(id, { enabled, intervalMinutes }));
    } catch (err) {
      return badRequest(c, err);
    }
  })
  .patch("/sessions/:id/settings", jsonBody(sessionSettingsSchema), async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    const { mode, ...model } = c.req.valid("json");
    try {
      // The mode applies from the next call, so it can change while the chat works; the model only between runs.
      if (mode) setMode(id, mode);
      if (Object.keys(model).length) {
        const session = updateSessionSettings(id, model);
        await getRuntime().configure(conversationOf(id), { model: { provider: session.provider, model: session.model, reasoningEffort: session.reasoningEffort } });
      }
      return c.json(getSession(id));
    } catch (err) {
      return c.json({ error: errorMessage(err) }, 409);
    }
  })
  .get("/sessions/defaults", async (c) => c.json(await chatDefaults()))
  .post("/sessions", defaultingJsonBody(sessionCreateSchema), async (c) => {
    try {
      return c.json(await createChat(c.req.valid("json")));
    } catch (err) {
      return failure(c, err);
    }
  });
