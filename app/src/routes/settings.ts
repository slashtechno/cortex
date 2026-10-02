import { Hono } from "hono";
import { z } from "zod";
import { getSession, updateSessionSettings } from "../db/sessions.ts";
import { listProviders } from "../models/registry.ts";
import { listModels, getModelCapabilities, invalidateModelListCache } from "../models/discovery.ts";
import { loadConfig, updateConfigOverride, deleteConfigOverrideKey } from "../config/load.ts";
import { getRecentDenials } from "../sandbox/egressProxy.ts";
import { restartSchedulerTick } from "../scheduler/tick.ts";
import { restartHeartbeat } from "../scheduler/heartbeat.ts";
import { readMemory, writeMemory } from "../memory/memory.ts";
import { buildSystemPrompt } from "../run/systemPrompt.ts";
import { jsonBody } from "./validate.ts";

const putMemorySchema = z.object({ content: z.string() });

const upsertProviderSchema = z.object({
  base_url: z.string().optional(),
  label: z.string().optional(),
  api_key_secret: z.string().optional(),
  // Wire protocol used to talk to base_url — see models/registry.ts's ProviderKind.
  // Omitted/absent means "openai-compatible" (models/registry.ts's resolveModel default).
  kind: z.enum(["openai-compatible", "ollama-native"]).optional(),
});

const patchConfigSchema = z.object({
  model: z
    .object({
      provider: z.string().optional(),
      name: z.string().optional(),
      reasoning_effort: z.string().nullable().optional(),
      // Bounds a single model call against a connection that's open but never responds — see
      // config/load.ts's CortexConfig.model.timeout_s and run/loop.ts.
      timeout_s: z.number().positive().optional(),
    })
    .optional(),
  classifier: z.object({
    provider: z.string().optional(),
    name: z.string().optional(),
    timeout_s: z.number().optional(),
  }).optional(),
  agent: z
    .object({
      auto_compact: z.enum(["never", "automated", "always"]).optional(),
      // Previously file-only (data/config.toml) — see config/load.ts's CortexConfig.agent for
      // what each one bounds. Takes effect immediately, not just on next boot — see the
      // restartSchedulerTick/restartHeartbeat call below.
      loop_interval_seconds: z.number().positive().optional(),
      max_tool_retries: z.number().int().nonnegative().optional(),
      max_model_retries: z.number().int().nonnegative().optional(),
      max_truncation_retries: z.number().int().nonnegative().optional(),
      compact_at: z.number().min(0.1).max(1).optional(),
      compact_keep_recent_tokens: z.number().int().nonnegative().optional(),
      max_tool_result_chars: z.number().int().positive().optional(),
      auto_continue: z.enum(["never", "chat", "always"]).optional(),
      max_auto_continues: z.number().int().nonnegative().optional(),
    })
    .optional(),
  // Previously file-only. session_ttl_minutes only affects sessions created/refreshed after the
  // change — see auth/middleware.ts.
  auth: z.object({ session_ttl_minutes: z.number().positive().optional() }).optional(),
  // Minimal Identity setting — surfaced in the system prompt (run/systemPrompt.ts), not
  // validated beyond "is a string": timezone is free text, not checked against the IANA database.
  identity: z.object({ name: z.string().optional(), timezone: z.string().optional() }).optional(),
  // Previously file-only, and the sweep itself was unwired until index.ts's boot-time
  // pruneSessionsOlderThan call — see db/sessions.ts.
  sessions: z.object({ retention_days: z.number().int().nonnegative().optional() }).optional(),
  // Previously hardcoded in sandbox/egressProxy.ts (the worst offender in a file-only-config
  // audit). The full list, not a delta — updateConfigOverride's shallow merge replaces the
  // sandbox section's egress_allowlist key wholesale, same as any other field here.
  sandbox: z.object({ egress_allowlist: z.array(z.string()).optional() }).optional(),
});

const sessionSettingsSchema = z.object({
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
  // Any combination of: model (the default provider/model new sessions inherit — see
  // routes/chat.ts's POST /sessions and scheduler/tick.ts's runJob), classifier (the risk
  // classifier's own provider/model — app/src/classifier/classify.ts), agent (retry/compaction
  // bounds), auth (session TTL), sessions (retention).
  .patch("/config", jsonBody(patchConfigSchema), async (c) => {
    const body = c.req.valid("json");
    if (!body.model && !body.classifier && !body.agent && !body.auth && !body.identity && !body.sessions && !body.sandbox) {
      return c.json({ error: "model, classifier, agent, auth, identity, sessions, or sandbox required" }, 400);
    }
    const patch: Record<string, unknown> = {};
    if (body.agent) patch.agent = body.agent;
    if (body.auth) patch.auth = body.auth;
    if (body.identity) patch.identity = body.identity;
    if (body.sessions) patch.sessions = body.sessions;
    if (body.sandbox) patch.sandbox = body.sandbox;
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
    if (body.agent && "loop_interval_seconds" in body.agent && body.agent.loop_interval_seconds != null) {
      const intervalMs = body.agent.loop_interval_seconds * 1000;
      restartSchedulerTick(intervalMs);
      restartHeartbeat(intervalMs);
    }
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
  })
  // In-memory, newest first, capped at 50 — see egressProxy.ts's recordDenial. Previously a
  // denied CONNECT/plain-HTTP request left no trace anywhere a user could see.
  .get("/sandbox/egress-denials", async (c) => c.json({ denials: getRecentDenials() }))
  // The Memory file (memory/memory.ts) — same content the model sees in its system prompt every
  // turn (run/systemPrompt.ts), readable/editable by the user here directly.
  .get("/memory", async (c) => c.json({ content: await readMemory() }))
  .put("/memory", jsonBody(putMemorySchema), async (c) => {
    await writeMemory(c.req.valid("json").content);
    return c.json({ ok: true });
  })
  // Read-only preview for Settings — no real session is open here, so a fixed placeholder id
  // stands in (buildSystemPrompt only uses it for the real-browser-mode note, which resolves to
  // "isolated" for any session that doesn't exist).
  .get("/system-prompt", async (c) => c.json({ prompt: await buildSystemPrompt("settings-preview") }));
