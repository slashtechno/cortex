import { Hono } from "hono";
import { z } from "zod";
import { listProviders } from "../models/registry.ts";
import { listModels, getModelCapabilities, invalidateModelListCache } from "../models/discovery.ts";
import { loadConfig, updateConfigOverride, deleteConfigOverrideKey } from "../config/load.ts";
import { getRecentDenials } from "../sandbox/egressProxy.ts";
import { restartSchedulerTick } from "../scheduler/tick.ts";
import { restartHeartbeat } from "../scheduler/heartbeat.ts";
import { MEMORY_MAX_CHARS, addMemoryEntry, editMemoryEntry, readMemory, removeMemoryEntry } from "../memory/memory.ts";
import { buildSystemPrompt } from "../run/systemPrompt.ts";
import { jsonBody } from "./validate.ts";

const memoryTextSchema = z.object({ text: z.string().trim().min(1) });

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
      timeout_s: z.number().positive().optional(),
    })
    .optional(),
  classifier: z
    .object({
      provider: z.string().optional(),
      name: z.string().optional(),
      timeout_s: z.number().positive().optional(),
    })
    .optional(),
  agent: z
    .object({
      auto_compact: z.enum(["never", "automated", "always"]).optional(),
      loop_interval_seconds: z.number().positive().optional(),
      max_tool_retries: z.number().int().nonnegative().optional(),
      max_model_retries: z.number().int().nonnegative().optional(),
      max_truncation_retries: z.number().int().nonnegative().optional(),
      max_steps: z.number().int().positive().optional(),
      compact_at: z.number().min(0.1).max(1).optional(),
      compact_keep_recent_tokens: z.number().int().nonnegative().optional(),
      max_tool_result_chars: z.number().int().positive().optional(),
      auto_continue: z.enum(["never", "chat", "always"]).optional(),
      max_auto_continues: z.number().int().nonnegative().optional(),
    })
    .optional(),
  notifications: z
    .object({
      url: z.string().refine((u) => /^https?:\/\//.test(u) || u === "", "must be an http(s) URL").optional(),
      format: z.enum(["text", "json"]).optional(),
    })
    .optional(),
  auth: z.object({ session_ttl_minutes: z.number().positive().optional() }).optional(),
  identity: z.object({ name: z.string().optional(), timezone: z.string().optional() }).optional(),
  sessions: z.object({ retention_days: z.number().int().nonnegative().optional() }).optional(),
  // The full list: updateConfigOverride's shallow merge replaces the whole key.
  sandbox: z.object({ egress_allowlist: z.array(z.string()).optional() }).optional(),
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
    const updated = await updateConfigOverride(patch);
    const loopSeconds = body.agent?.loop_interval_seconds;
    if (loopSeconds != null) {
      restartSchedulerTick(loopSeconds * 1000);
      restartHeartbeat(loopSeconds * 1000);
    }
    return c.json(updated);
  })
  // In-memory, newest first, capped at 50.
  .get("/sandbox/egress-denials", async (c) => c.json({ denials: getRecentDenials() }))
  // Memory entries: what the model sees in its system prompt every turn. No size cap here; the cap is on the agent's own changes.
  .get("/memory", async (c) => c.json({ entries: await readMemory(), agentLimit: MEMORY_MAX_CHARS }))
  .post("/memory", jsonBody(memoryTextSchema), async (c) => c.json(await addMemoryEntry(c.req.valid("json").text)))
  .put("/memory/:id", jsonBody(memoryTextSchema), async (c) =>
    (await editMemoryEntry(c.req.param("id"), c.req.valid("json").text)) ? c.json({ ok: true }) : c.notFound()
  )
  .delete("/memory/:id", async (c) => ((await removeMemoryEntry(c.req.param("id"))) ? c.json({ ok: true }) : c.notFound()))
  // Preview for Settings. The placeholder id has no session, so the real-browser note reads "isolated".
  .get("/system-prompt", async (c) => c.json({ prompt: await buildSystemPrompt("settings-preview") }));
