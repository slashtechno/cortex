import { Hono } from "hono";
import { getSession, updateSessionSettings } from "../db/sessions.ts";
import { listProviders } from "../models/registry.ts";
import { listModels, getModelCapabilities } from "../models/discovery.ts";
import { loadConfig, updateConfigOverride, deleteConfigOverrideKey } from "../config/load.ts";

export const settingsRoutes = new Hono();

settingsRoutes.get("/providers", async (c) => c.json({ providers: await listProviders() }));

// Empty `models` means this provider doesn't expose /v1/models (or isn't reachable) — the
// picker falls back to free-text entry in that case, not an error.
settingsRoutes.get("/providers/:id/models", async (c) => {
  const providerId = c.req.param("id");
  const models = await listModels(providerId);
  const withCapabilities = await Promise.all(
    models.map(async (m) => ({ id: m.id, ...(await getModelCapabilities(providerId, m.id)) }))
  );
  return c.json({ models: withCapabilities });
});

// Add or edit one provider entry — id doubles as the config.toml table key, so this both
// creates a new provider and edits an existing one (same id overwrites).
settingsRoutes.put("/providers/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{ base_url?: string; label?: string; api_key_secret?: string }>();
  if (!body.base_url) return c.json({ error: "base_url required" }, 400);
  try {
    new URL(body.base_url);
  } catch {
    return c.json({ error: "base_url must be a valid URL" }, 400);
  }
  // Required, not optional — resolveModel refuses to call a provider with no
  // api_key_secret configured, and providers don't share a credential to fall back to.
  if (!body.api_key_secret?.trim()) return c.json({ error: "api_key_secret required" }, 400);
  await updateConfigOverride({
    providers: { [id]: { base_url: body.base_url, label: body.label, api_key_secret: body.api_key_secret.trim() } },
  });
  return c.json({ providers: await listProviders() });
});

// Only removes providers added/overridden in data/config.toml — a provider that only exists
// in the base config.toml has nothing to delete there, so this 404s instead of no-op'ing.
settingsRoutes.delete("/providers/:id", async (c) => {
  const removed = await deleteConfigOverrideKey("providers", c.req.param("id"));
  if (!removed) return c.json({ error: "not found in data/config.toml overrides" }, 404);
  return c.json({ providers: await listProviders() });
});

settingsRoutes.get("/config", async (c) => c.json(await loadConfig()));

// Only default_mode is writable here — model/classifier config stays a config.toml-only edit.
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
