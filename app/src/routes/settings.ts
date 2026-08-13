import { Hono } from "hono";
import { getSession, updateSessionSettings } from "../db/sessions.ts";
import { listProviders } from "../models/registry.ts";
import { loadConfig, updateConfigOverride } from "../config/load.ts";

export const settingsRoutes = new Hono();

settingsRoutes.get("/providers", (c) => c.json({ providers: listProviders() }));

settingsRoutes.get("/config", async (c) => c.json(await loadConfig()));

// Only default_mode is writable here — model/classifier config stays a
// config.toml-only edit for now (see that file's header comment on why
// it's flat TOML rather than DB-backed). Lives under [auth] in the TOML
// (see config/load.ts's CortexConfig), not top-level.
settingsRoutes.patch("/config", async (c) => {
  const body = await c.req.json<{ default_mode?: "basic" | "ask" | "dangerous" }>();
  if (!body.default_mode) return c.json({ error: "default_mode required" }, 400);
  const updated = await updateConfigOverride({ auth: { default_mode: body.default_mode } });
  return c.json(updated);
});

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
