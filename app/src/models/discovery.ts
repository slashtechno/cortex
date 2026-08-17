// Best-effort model discovery/capability detection. Capabilities come from models.dev
// (https://models.dev/api.json), keyed by the same provider ids as this project's own
// config.toml. A provider not in that catalog just means "unknown" here, not an error —
// messages.ts skips history trimming when the context window is unknown, and
// supportsVision() treats unknown the same as "no".
import { loadConfig } from "../config/load.ts";
import { resolveApiKey } from "./resolveApiKey.ts";

export interface ModelCapabilities {
  vision: boolean | null; // null = undetected, not "false"
  contextLength: number | null;
  reasoning: boolean | null; // null = undetected, not "false"
  // Valid values for this model's reasoning effort, e.g. ["low","medium","high"] — varies per
  // model (models.dev's own catalog shows some models only support ["high","max"]), so this is
  // never a fixed enum. Empty when reasoning is unsupported/undetected.
  reasoningEffortOptions: string[];
}

export interface ModelListing {
  id: string;
}

interface ModelsDevModel {
  modalities?: { input?: string[] };
  limit?: { context?: number };
  reasoning?: boolean;
  reasoning_options?: { type?: string; values?: string[] }[];
}

interface ModelsDevProvider {
  api?: string;
  models?: Record<string, ModelsDevModel>;
}

type ModelsDevCatalog = Record<string, ModelsDevProvider>;

const MODELS_DEV_URL = "https://models.dev/api.json";

// Caches both success and failure — buildMessages() runs every loop iteration, so an
// uncached failed probe would be a network round trip on every single turn forever.
const modelListCache = new Map<string, ModelListing[]>();
const capabilitiesCache = new Map<string, ModelCapabilities>();

let modelsDevCatalog: Promise<ModelsDevCatalog> | null = null;
function fetchModelsDevCatalog(): Promise<ModelsDevCatalog> {
  if (!modelsDevCatalog) {
    modelsDevCatalog = fetch(MODELS_DEV_URL)
      .then((res) => {
        if (!res.ok) throw new Error(`${res.status}`);
        return res.json() as Promise<ModelsDevCatalog>;
      })
      .catch(() => {
        // Don't memoize a failure permanently — a transient network hiccup would otherwise
        // disable vision/context-window detection process-wide until restart. Clearing lets
        // the next lookup retry instead of replaying the same empty catalog forever.
        modelsDevCatalog = null;
        return {};
      });
  }
  return modelsDevCatalog;
}

// Fired at module load, unawaited — by the time a turn actually needs capability data the
// multi-MB download is usually already resolved instead of landing on that turn's critical path.
void fetchModelsDevCatalog();

// Cached per providerId only; a miss is never memoized since it can mean "genuinely not in
// the catalog" or "the catalog fetch itself failed" — caching that ambiguity would defeat the retry.
const providerCache = new Map<string, ModelsDevProvider>();

// Matches on base_url first since config.toml's provider keys are user-renamable; falls back
// to a direct providerId match for anyone whose config key equals the catalog's provider id.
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
  // Only trust the providerId fallback when the catalog entry's `api` URL is unknown or
  // matches base_url — otherwise a config.toml id colliding with an unrelated models.dev
  // id (e.g. naming a self-hosted server "openai") would silently borrow its data.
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

// OpenAI-compatible /v1/models — every provider here already implements this surface.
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

// Call whenever a provider's config changes (add/edit/delete) — otherwise a previously
// cached empty result (e.g. from a base_url typo) would outlive the fix until process restart.
export function invalidateModelListCache(providerId: string): void {
  modelListCache.delete(providerId);
}

export async function getModelCapabilities(providerId: string, modelId: string): Promise<ModelCapabilities> {
  const cacheKey = `${providerId}:${modelId}`;
  const cached = capabilitiesCache.get(cacheKey);
  if (cached) return cached;

  const unknown: ModelCapabilities = { vision: null, contextLength: null, reasoning: null, reasoningEffortOptions: [] };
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
        reasoning: typeof model.reasoning === "boolean" ? model.reasoning : null,
        reasoningEffortOptions: [
          ...new Set((model.reasoning_options ?? []).filter((o) => o.type === "effort").flatMap((o) => o.values ?? [])),
        ],
      }
    : unknown;

  capabilitiesCache.set(cacheKey, result);
  return result;
}

// The single entry point for "does this model accept image input". No hardcoded
// prefix-list fallback: undetected genuinely means "no vision" here, not "guess."
export async function supportsVision(providerId: string, model: string): Promise<boolean> {
  return (await getModelCapabilities(providerId, model)).vision === true;
}
