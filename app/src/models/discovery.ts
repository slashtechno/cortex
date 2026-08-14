// Best-effort model discovery/capability detection. Two things this can
// learn that config/prefix-heuristics can't: what models a provider
// actually has right now (for the model picker), and a model's real context
// window and vision support, without a hand-maintained prefix list going
// stale the moment a new model ships. Capabilities come from models.dev
// (https://models.dev/api.json) — an open, community-maintained catalog
// covering effectively every provider/model, keyed by the same provider ids
// as opencode/pi and (not coincidentally) this project's own config.toml
// (e.g. "ollama-cloud"). A provider not in that catalog (self-hosted,
// unlisted) just means "unknown" here, not an error — messages.ts skips
// history trimming when the context window is unknown, rather than
// guessing, and supportsVision() treats unknown the same as "no".
import { loadConfig } from "../config/load.ts";
import { resolveApiKey } from "./resolveApiKey.ts";

export interface ModelCapabilities {
  vision: boolean | null; // null = undetected, not "false"
  contextLength: number | null;
}

export interface ModelListing {
  id: string;
}

interface ModelsDevModel {
  modalities?: { input?: string[] };
  limit?: { context?: number };
}

interface ModelsDevProvider {
  api?: string;
  models?: Record<string, ModelsDevModel>;
}

type ModelsDevCatalog = Record<string, ModelsDevProvider>;

const MODELS_DEV_URL = "https://models.dev/api.json";

// Caches both success AND failure per (providerId) / (providerId, modelId)
// — buildMessages() runs on every loop iteration, so an uncached failed
// probe would be a network round trip on every single turn forever.
const modelListCache = new Map<string, ModelListing[]>();
const capabilitiesCache = new Map<string, ModelCapabilities>();

// Fetched once per process lifetime — 185 providers' worth of models is a
// few MB, not worth re-fetching on every capability lookup. An unreachable
// models.dev degrades every lookup to "unknown" for this process's life,
// same posture as any other cache-the-failure-too path here.
let modelsDevCatalog: Promise<ModelsDevCatalog> | null = null;
function fetchModelsDevCatalog(): Promise<ModelsDevCatalog> {
  if (!modelsDevCatalog) {
    modelsDevCatalog = fetch(MODELS_DEV_URL)
      .then((res) => {
        if (!res.ok) throw new Error(`${res.status}`);
        return res.json() as Promise<ModelsDevCatalog>;
      })
      .catch(() => {
        // Don't memoize a failure for the process lifetime — only a
        // successful fetch is worth permanently caching. A transient
        // network hiccup (e.g. racing container network readiness at
        // startup) would otherwise permanently disable vision/context-
        // window detection for every provider and model, not just the one
        // caller that hit it, until the process restarts. Clearing lets the
        // NEXT lookup retry instead of replaying the same empty catalog
        // forever.
        modelsDevCatalog = null;
        return {};
      });
  }
  return modelsDevCatalog;
}

// Fire off the fetch at module load rather than waiting for the first real
// caller — this module is imported well before the server accepts requests
// (via chat routes -> run/messages.ts), so by the time any turn actually
// needs capability data the multi-MB download is usually already resolved
// instead of landing on that turn's critical path. Unawaited on purpose:
// nothing here needs the result yet, and getModelCapabilities()/listModels()
// still correctly await the same in-flight promise if it hasn't resolved.
void fetchModelsDevCatalog();

// Resolved provider is cached per providerId (not per providerId:modelId,
// like capabilitiesCache below) — every model under the same provider would
// otherwise repeat the same linear scan over ~185 catalog entries. Only a
// FOUND provider is cached; a miss is never memoized, since a miss can mean
// "genuinely not in the catalog" or "the catalog fetch itself failed and
// returned {}" (see fetchModelsDevCatalog's retry-on-failure comment) —
// caching that ambiguity as permanent would defeat the retry.
const providerCache = new Map<string, ModelsDevProvider>();

// Matches on base_url first, not providerId — config.toml's provider keys
// are user-chosen and can be renamed away from the shipped "ollama-cloud"
// default without the underlying endpoint changing, so the URL is the more
// durable identity. Falls back to a direct providerId match for anyone
// whose config key happens to equal the catalog's provider id.
async function findModelsDevProvider(providerId: string, baseUrl: string | undefined): Promise<ModelsDevProvider | null> {
  const cached = providerCache.get(providerId);
  if (cached) return cached;

  const catalog = await fetchModelsDevCatalog();
  const normalized = baseUrl?.replace(/\/+$/, "");
  if (normalized) {
    for (const provider of Object.values(catalog)) {
      if (provider.api?.replace(/\/+$/, "") === normalized) {
        providerCache.set(providerId, provider);
        return provider;
      }
    }
  }
  // providerId fallback: only trust it when the catalog entry's own `api`
  // URL is unknown or actually matches this provider's configured base_url.
  // Without this guard, a user-chosen config.toml provider id that happens
  // to collide with an unrelated models.dev provider id (e.g. naming a
  // self-hosted server "openai") would silently borrow that unrelated
  // provider's vision/context-length data.
  const byId = catalog[providerId];
  if (byId && (!byId.api || !normalized || byId.api.replace(/\/+$/, "") === normalized)) {
    providerCache.set(providerId, byId);
    return byId;
  }
  return null;
}

async function authHeaders(providerId: string): Promise<Record<string, string>> {
  const cfg = await loadConfig();
  const apiKey = await resolveApiKey(cfg.providers?.[providerId]?.api_key_secret);
  return { Authorization: `Bearer ${apiKey}` };
}

// OpenAI-compatible /v1/models — part of the standard surface every
// provider here already implements (it's how AI SDK's provider works at
// all), so this works for any provider.
export async function listModels(providerId: string): Promise<ModelListing[]> {
  const cached = modelListCache.get(providerId);
  if (cached) return cached;

  const cfg = await loadConfig();
  const baseUrl = cfg.providers?.[providerId]?.base_url;
  if (!baseUrl) return [];

  try {
    const headers = await authHeaders(providerId);
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, { headers });
    if (!res.ok) throw new Error(`${res.status}`);
    const body = (await res.json()) as { data?: { id: string }[] };
    const models = (body.data ?? []).map((m) => ({ id: m.id }));
    modelListCache.set(providerId, models);
    return models;
  } catch {
    modelListCache.set(providerId, []); // cache the failure too
    return [];
  }
}

export async function getModelCapabilities(providerId: string, modelId: string): Promise<ModelCapabilities> {
  const cacheKey = `${providerId}:${modelId}`;
  const cached = capabilitiesCache.get(cacheKey);
  if (cached) return cached;

  const unknown: ModelCapabilities = { vision: null, contextLength: null };
  const cfg = await loadConfig();
  const baseUrl = cfg.providers?.[providerId]?.base_url;
  if (!baseUrl) {
    capabilitiesCache.set(cacheKey, unknown);
    return unknown;
  }

  const provider = await findModelsDevProvider(providerId, baseUrl);
  const model = provider?.models?.[modelId];
  const result: ModelCapabilities = model
    ? {
        vision: model.modalities?.input ? model.modalities.input.includes("image") : null,
        contextLength: typeof model.limit?.context === "number" ? model.limit.context : null,
      }
    : unknown;

  capabilitiesCache.set(cacheKey, result);
  return result;
}
