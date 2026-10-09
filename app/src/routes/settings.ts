import { Hono } from "hono";
import { z } from "zod";
import { listProviders } from "../models/registry.ts";
import { listModels, getModelCapabilities, invalidateModelListCache } from "../models/discovery.ts";
import { loadConfig, updateConfigOverride, deleteConfigOverrideKey } from "../config/load.ts";
import { buildSystemPrompt } from "../runtime/systemPrompt.ts";
import type { ReviewSettings } from "@cortex/shared";
import { reviewConfig } from "../runtime/index.ts";
import { jsonBody } from "./validate.ts";

const upsertProviderSchema = z.object({
  base_url: z.string().optional(),
  label: z.string().optional(),
  api_key_secret: z.string().optional(),
  kind: z.enum(["openai-compatible", "ollama-native"]).optional(),
  context_length: z.number().int().positive().optional(),
});

const patchConfigSchema = z.object({
  model: z
    .object({
      provider: z.string().optional(),
      name: z.string().optional(),
      reasoning_effort: z.string().nullable().optional(),
    })
    .optional(),
  agent: z.object({ auto_compact: z.boolean().optional() }).optional(),
  notifications: z
    .object({
      url: z.string().refine((u) => /^https?:\/\//.test(u) || u === "", "must be an http(s) URL").optional(),
      format: z.enum(["text", "json"]).optional(),
    })
    .optional(),
  sessions: z.object({ cross_session: z.boolean().optional() }).optional(),
  identity: z.object({ name: z.string().optional(), timezone: z.string().optional() }).optional(),
});

const reviewSchema = z.object({
  defaultMode: z.enum(["strict", "auto"]).optional(),
  url: z.string().url().optional(),
  model: z.string().min(1).optional(),
});

export const settingsRoutes = new Hono()
  .get("/providers", async (c) => c.json({ providers: await listProviders() }))
  // Empty `models` means the provider has no /v1/models or is unreachable; the picker falls back to free text.
  .get("/providers/:id/models", async (c) => {
    const providerId = c.req.param("id");
    const models = await listModels(providerId);
    const withCapabilities = await Promise.all(
      models.map(async (m) => ({ id: m.id, ...(await getModelCapabilities(providerId, m.id)) }))
    );
    return c.json({ models: withCapabilities });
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
    // Optional: a server that needs no key names none. Providers never share a secret.
    const apiKeySecret = body.api_key_secret?.trim();
    await updateConfigOverride({
      providers: {
        [id]: {
          base_url: body.base_url,
          label: body.label,
          ...(apiKeySecret ? { api_key_secret: apiKeySecret } : {}),
          ...(body.context_length ? { context_length: body.context_length } : {}),
          kind: body.kind ?? "openai-compatible",
        },
      },
    });
    invalidateModelListCache(id);
    return c.json({ providers: await listProviders() });
  })
  // Only removes providers in data/config.toml; one defined only in the base config.toml 404s.
  .delete("/providers/:id", async (c) => {
    const id = c.req.param("id");
    const removed = await deleteConfigOverrideKey("providers", id);
    if (!removed) return c.json({ error: "not found in data/config.toml overrides" }, 404);
    invalidateModelListCache(id);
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
    await updateConfigOverride({
      ...(body.defaultMode ? { approval: { default_mode: body.defaultMode } } : {}),
      ...(body.url || body.model ? { review: { ...(body.url ? { url: body.url } : {}), ...(body.model ? { model: body.model } : {}) } } : {}),
    });
    return c.json(await reviewSettings());
  })
  // Preview for Settings. The placeholder id has no session, so the real-browser note reads "isolated".
  .get("/system-prompt", async (c) => c.json({ prompt: await buildSystemPrompt("settings-preview") }));

async function reviewSettings(): Promise<ReviewSettings> {
  const cfg = await reviewConfig();
  return { defaultMode: (await loadConfig()).approval?.default_mode ?? "strict", url: cfg.url, model: cfg.model };
}
