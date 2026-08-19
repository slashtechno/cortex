import { Hono } from "hono";
import { z } from "zod";
import { getSession, updateSessionSettings } from "../db/sessions.ts";
import { listProviders } from "../models/registry.ts";
import { listModels, getModelCapabilities, invalidateModelListCache } from "../models/discovery.ts";
import { loadConfig, updateConfigOverride, deleteConfigOverrideKey } from "../config/load.ts";
import { jsonBody } from "./validate.ts";

const upsertProviderSchema = z.object({
  base_url: z.string().optional(),
  label: z.string().optional(),
  api_key_secret: z.string().optional(),
  // Wire protocol used to talk to base_url — see models/registry.ts's ProviderKind.
  // Omitted/absent means "openai-compatible" (models/registry.ts's resolveModel default).
  kind: z.enum(["openai-compatible", "ollama-native"]).optional(),
});

const patchConfigSchema = z.object({
  default_mode: z.enum(["basic", "ask", "dangerous"]).optional(),
  model: z
    .object({
      provider: z.string().optional(),
      name: z.string().optional(),
      reasoning_effort: z.string().nullable().optional(),
    })
    .optional(),
  classifier: z.object({
    provider: z.string().optional(),
    name: z.string().optional(),
    timeout_s: z.number().optional(),
  }).optional(),
  agent: z.object({
    auto_compact: z.enum(["never", "automated", "always"]).optional(),
  }).optional(),
});

const sessionSettingsSchema = z.object({
  mode: z.enum(["basic", "ask", "dangerous"]).optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  reasoningEffort: z.string().nullable().optional(),
});

// Chained (not `x.get(...)` statements) — Hono's RPC client only infers
// types for routes registered in one continuous expression like this.
export const settingsRoutes = new Hono()
  .get("/providers", async (c) => c.json({ providers: await listProviders() }))
  // Empty `models` means this provider doesn't expose /v1/models (or isn't reachable) — the
  // picker falls back to free-text entry in that case, not an error.
  .get("/providers/:id/models", async (c) => {
    const providerId = c.req.param("id");
    const models = await listModels(providerId);
    const withCapabilities = await Promise.all(
      models.map(async (m) => ({ id: m.id, ...(await getModelCapabilities(providerId, m.id)) }))
    );
    return c.json({ models: withCapabilities });
  })
  // Add or edit one provider entry — id doubles as the config.toml table key, so this both
  // creates a new provider and edits an existing one (same id overwrites).
  .put("/providers/:id", jsonBody(upsertProviderSchema), async (c) => {
    const id = c.req.param("id");
    const body = c.req.valid("json");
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
      providers: {
        [id]: {
          base_url: body.base_url,
          label: body.label,
          api_key_secret: body.api_key_secret.trim(),
          kind: body.kind ?? "openai-compatible",
        },
      },
    });
    invalidateModelListCache(id);
    return c.json({ providers: await listProviders() });
  })
  // Only removes providers added/overridden in data/config.toml — a provider that only exists
  // in the base config.toml has nothing to delete there, so this 404s instead of no-op'ing.
  .delete("/providers/:id", async (c) => {
    const id = c.req.param("id");
    const removed = await deleteConfigOverrideKey("providers", id);
    if (!removed) return c.json({ error: "not found in data/config.toml overrides" }, 404);
    invalidateModelListCache(id);
    return c.json({ providers: await listProviders() });
  })
  .get("/config", async (c) => c.json(await loadConfig()))
  // default_mode, model (the default provider/model new sessions inherit — see
  // routes/chat.ts's POST /sessions and scheduler/tick.ts's runJob), and/or classifier (the
  // risk classifier's own provider/model — app/src/classifier/classify.ts).
  .patch("/config", jsonBody(patchConfigSchema), async (c) => {
    const body = c.req.valid("json");
    if (!body.default_mode && !body.model && !body.classifier && !body.agent) {
      return c.json({ error: "default_mode, model, classifier, or agent required" }, 400);
    }
    const patch: Record<string, unknown> = {};
    if (body.default_mode) patch.auth = { default_mode: body.default_mode };
    if (body.agent) patch.agent = body.agent;
    if (body.model) {
      patch.model = body.model;
      // TOML has no null -- smol-toml's stringify() silently OMITS a null field instead of
      // writing it, so a null here would vanish on write and the base config.toml's own value
      // would win again on the next read. "" is a real TOML string that survives a write/reparse
      // round trip, so it's the sentinel for "explicitly cleared" (readers treat "" as absent).
      // Only touched when the field was actually sent -- omitting it here (like provider/name
      // when unset) must leave the existing override value alone, not overwrite it with undefined.
      if ("reasoning_effort" in body.model && body.model.reasoning_effort === null) {
        (patch.model as { reasoning_effort: string }).reasoning_effort = "";
      }
    }
    if (body.classifier) patch.classifier = body.classifier;
    const updated = await updateConfigOverride(patch);
    return c.json(updated);
  })
  .patch("/sessions/:id/settings", jsonBody(sessionSettingsSchema), async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    const body = c.req.valid("json");
    try {
      const updated = updateSessionSettings(id, body);
      return c.json(updated);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
    }
  });
