import { Hono } from "hono";
import { getSession, updateSessionSettings } from "../db/sessions.ts";
import { listProviders } from "../models/registry.ts";
import { loadConfig } from "../config/load.ts";

export const settingsRoutes = new Hono();

settingsRoutes.get("/providers", (c) => c.json({ providers: listProviders() }));

settingsRoutes.get("/config", async (c) => c.json(await loadConfig()));

settingsRoutes.patch("/sessions/:id/settings", async (c) => {
  const id = c.req.param("id");
  if (!getSession(id)) return c.notFound();
  const body = await c.req.json<{ mode?: "basic" | "ask" | "dangerous"; provider?: string; model?: string }>();
  try {
    const updated = updateSessionSettings(id, body);
    return c.json(updated);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
  }
});
