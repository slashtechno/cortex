import { Hono } from "hono";
import { z } from "zod";
import { listProviders, removeProvider, saveProvider } from "../models/registry.ts";
import { listModels, getModelCapabilities } from "../models/discovery.ts";
import { loadConfig, updateConfigOverride, deleteConfigOverrideKey } from "../config/load.ts";
import { providerKind } from "../config/types.ts";
import { addPreset, PresetUnavailable } from "../models/presets.ts";
import { assignedProfile, resolveProfile, setModelProfile } from "../models/profiles.ts";
import { buildSystemPrompt } from "../runtime/systemPrompt.ts";
import { DEFAULT_DECISION_MODEL, isOllamaKind, isPresetId, PROFILE_NAMES, PROVIDER_KINDS, type ReviewSettings } from "@cortex/shared";
import { getBox, reviewConfig } from "../runtime/index.ts";
import { jsonBody } from "./validate.ts";

const upsertProviderSchema = z.object({
  base_url: z.string().optional(),
  label: z.string().optional(),
  api_key_secret: z.string().optional(),
  kind: z.enum(PROVIDER_KINDS).optional(),
  context_length: z.number().int().positive().optional(),
});

const modelProfileSchema = z.object({ model: z.string().min(1), profile: z.enum(PROFILE_NAMES).nullable() });

const patchConfigSchema = z.object({
  model: z.object({ provider: z.string().optional(), name: z.string().optional(), reasoning_effort: z.string().nullable().optional() }).optional(),
  agent: z.object({ auto_compact: z.boolean().optional() }).optional(),
  notifications: z.object({ url: z.httpUrl().or(z.literal("")).optional(), format: z.enum(["text", "json"]).optional() }).optional(),
  sessions: z.object({ cross_session: z.boolean().optional() }).optional(),
  identity: z.object({ name: z.string().optional(), timezone: z.string().optional() }).optional(),
});

const reviewSchema = z.object({ defaultMode: z.enum(["strict", "auto"]).optional(), provider: z.string().min(1).nullable().optional(), url: z.string().url().optional(), model: z.string().min(1).optional() });

export const settingsRoutes = new Hono()
  .get("/providers", async (c) => c.json({ providers: await listProviders() }))
  // Empty `models` means the provider has no /v1/models or is unreachable; the picker falls back to free text.
  .get("/providers/:id/models", async (c) => {
    const providerId = c.req.param("id");
    const models = await listModels(providerId);
    const withCapabilities = await Promise.all(
      models.map(async (m) => {
        const [capabilities, effective, assigned] = await Promise.all([getModelCapabilities(providerId, m.id), resolveProfile(providerId, m.id), assignedProfile(providerId, m.id)]);
        return { id: m.id, ...capabilities, profile: { assigned, effective: effective.name, source: effective.source } };
      })
    );
    // Assignments for models the server no longer lists; only knowable when it listed any.
    const assignments = Object.entries((await loadConfig()).providers?.[providerId]?.model_profiles ?? {});
    const staleProfiles = models.length ? assignments.filter(([model]) => !models.some((m) => m.id === model)).map(([model, profile]) => ({ model, profile })) : [];
    return c.json({ models: withCapabilities, staleProfiles });
  })
  // Assigns a profile to one model, or clears it with null.
  .put("/providers/:id/model-profile", jsonBody(modelProfileSchema), async (c) => {
    const id = c.req.param("id");
    const { model, profile } = c.req.valid("json");
    try {
      await setModelProfile(id, model, profile);
    } catch (e) {
      return c.json({ error: (e as Error).message }, 404);
    }
    return c.json({ providers: await listProviders() });
  })
  // Creates or overwrites one provider; the id is its config.toml table key.
  .put("/providers/:id", jsonBody(upsertProviderSchema), async (c) => {
    const id = c.req.param("id");
    const body = c.req.valid("json");
    if (!body.base_url) return c.json({ error: "base_url required" }, 400);
    try {
      new URL(body.base_url);
    } catch {
      return c.json({ error: "base_url must be a valid URL" }, 400);
    }
    await saveProvider(id, body);
    return c.json({ providers: await listProviders() });
  })
  // Adds a preset from PROVIDER_PRESETS; a local server is saved only when it answers.
  .post("/providers/presets/:id", async (c) => {
    const id = c.req.param("id");
    if (!isPresetId(id)) return c.json({ error: `unknown preset "${id}"` }, 404);
    try {
      await addPreset(id);
    } catch (e) {
      if (e instanceof PresetUnavailable) return c.json({ error: e.message }, 502);
      throw e;
    }
    return c.json({ providers: await listProviders() });
  })
  // Also clears the default model and decision model when they named this provider.
  .delete("/providers/:id", async (c) => {
    if (!(await removeProvider(c.req.param("id")))) return c.json({ error: "no such provider" }, 404);
    return c.json({ providers: await listProviders() });
  })
  .get("/config", async (c) => c.json(await loadConfig()))
  // Any combination of the sections in patchConfigSchema. Writes data/config.toml's override layer.
  .patch("/config", jsonBody(patchConfigSchema), async (c) => {
    const body = c.req.valid("json");
    if (Object.keys(body).length === 0) {
      return c.json({ error: `one of ${Object.keys(patchConfigSchema.shape).join(", ")} required` }, 400);
    }
    const patch: Record<string, unknown> = { ...body };
    // TOML has no null (smol-toml drops it on write), so "" is the stored "explicitly cleared"
    // sentinel; readers treat "" as unset. Only applied when the field was sent as null.
    if (body.model?.reasoning_effort === null) {
      patch.model = { ...body.model, reasoning_effort: "" };
    }
    return c.json(await updateConfigOverride(patch));
  })
  // Default approval mode for new chats, and the decision model auto mode asks.
  .get("/settings/review", async (c) => c.json(await reviewSettings()))
  .patch("/settings/review", jsonBody(reviewSchema), async (c) => {
    const body = c.req.valid("json");
    if (body.provider === null) {
      await deleteConfigOverrideKey("review", "provider");
      if (!body.model) await deleteConfigOverrideKey("review", "model"); // the provider's decision model means nothing on the fallback server
    }
    let model = body.model;
    if (body.provider) {
      const conf = (await loadConfig()).providers?.[body.provider];
      if (!conf) return c.json({ error: `no provider "${body.provider}"` }, 404);
      const kind = providerKind(body.provider, conf);
      if (!isOllamaKind(kind)) return c.json({ error: "a decision model runs on an Ollama provider" }, 400);
      // The previous provider's model name rarely exists on the new one.
      model ??= DEFAULT_DECISION_MODEL[kind];
    }
    await updateConfigOverride({
      ...(body.defaultMode ? { approval: { default_mode: body.defaultMode } } : {}),
      ...(body.provider || body.url || model
        ? { review: { ...(body.provider ? { provider: body.provider } : {}), ...(body.url ? { url: body.url } : {}), ...(model ? { model } : {}) } }
        : {}),
    });
    return c.json(await reviewSettings());
  })
  // Preview for Settings. The placeholder id has no session, so the real-browser note reads "isolated".
  .get("/system-prompt", async (c) => c.json({ prompt: await buildSystemPrompt("settings-preview", getBox()) }));

async function reviewSettings(): Promise<ReviewSettings> {
  const cfg = await reviewConfig();
  const config = await loadConfig();
  const provider = config.review?.provider && config.providers?.[config.review.provider] ? config.review.provider : null;
  return { defaultMode: config.approval?.default_mode ?? "strict", provider, url: cfg.url, model: cfg.model };
}
