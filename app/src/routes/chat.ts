import { Hono } from "hono";
import type { MiddlewareHandler } from "hono/types";
import { z } from "zod";
import { jsonBody, badRequest, errorMessage } from "./validate.ts";
import {
  createSession,
  listSessions,
  getSession,
  renameSession,
  setRealBrowserEnabled,
  updateSessionSettings,
} from "../db/sessions.ts";
import { setHeartbeat } from "../db/heartbeat.ts";
import { deleteSession } from "../sessions/lifecycle.ts";
import { loadConfig, requireDefaultModel } from "../config/load.ts";
import { computeContextBreakdown } from "../run/contextBreakdown.ts";

const titleSchema = z.object({ title: z.string().optional() });
const realBrowserSchema = z.object({ enabled: z.boolean().optional() });
const heartbeatSchema = z.object({ enabled: z.boolean().optional(), intervalMinutes: z.number().optional() });
const sessionCreateSchema = z.object({
  provider: z.string().optional(),
  model: z.string().optional(),
  reasoningEffort: z.string().optional(),
  title: z.string().optional(),
});
const sessionSettingsSchema = z.object({
  provider: z.string().optional(),
  model: z.string().optional(),
  reasoningEffort: z.string().nullable().optional(),
});

// Session creation takes every field as optional, so a missing, empty or malformed body means
// "all defaults". hono/validator's "json" target would 400 on malformed JSON before running.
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

// Session CRUD and per-session settings. Reading one session (with its events) is in sse.ts.
export const chatRoutes = new Hono()
  .get("/sessions", (c) => c.json(listSessions()))
  .get("/sessions/:id/context", async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    try {
      return c.json(await computeContextBreakdown(id));
    } catch (err) {
      return badRequest(c, err);
    }
  })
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
  .delete("/sessions/:id", async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    await deleteSession(id);
    return c.json({ deleted: true });
  })
  // Per-session opt-in to attach to the user's own browser instead of the isolated one.
  .patch("/sessions/:id/real-browser", jsonBody(realBrowserSchema), async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    const { enabled } = c.req.valid("json");
    if (typeof enabled !== "boolean") return c.json({ error: "enabled (boolean) required" }, 400);
    return c.json(setRealBrowserEnabled(id, enabled));
  })
  // The human-facing counterpart of the set_heartbeat tool.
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
    try {
      return c.json(updateSessionSettings(id, c.req.valid("json")));
    } catch (err) {
      return c.json({ error: errorMessage(err) }, 409);
    }
  })
  .post("/sessions", defaultingJsonBody(sessionCreateSchema), async (c) => {
    const body = c.req.valid("json");
    const cfg = await loadConfig();
    const defaults = requireDefaultModel(cfg);
    const reasoningEffort = body.reasoningEffort ?? cfg.model?.reasoning_effort;
    return c.json(
      createSession({
        provider: body.provider ?? defaults.provider,
        model: body.model ?? defaults.name,
        // "" is config.toml's "explicitly cleared" sentinel, so `||` collapses it to null.
        reasoningEffort: reasoningEffort || null,
        trigger: "chat",
        title: body.title,
      })
    );
  });
