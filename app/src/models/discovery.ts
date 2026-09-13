// Best-effort model discovery/capability detection. Capabilities come from models.dev
// (https://models.dev/api.json), keyed by the same provider ids as this project's own
// config.toml. A provider not in that catalog just means "unknown" here, not an error —
// messages.ts skips history trimming when the context window is unknown, and
// supportsVision() treats unknown the same as "no".
import { loadConfig } from "../config/load.ts";
import { resolveApiKey } from "./resolveApiKey.ts";
import type { ProviderKind } from "./registry.ts";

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

// A connection that's open but never sends a response wouldn't hit the .catch() below at all —
// that only handles a REJECTED fetch, not one that's simply hanging — so a bare fetch() here could
// leave modelsDevCatalog permanently pending, wedging every future getModelCapabilities()/
// supportsVision() call (in this process, forever) on a promise that will never settle. Confirmed
// live: this exact gap hung a test that called buildMessages() before the model it was actually
// testing was ever reached. AbortSignal.timeout ensures the .catch() (and its existing "don't
// memoize a failure permanently" recovery) always eventually runs.
const DISCOVERY_FETCH_TIMEOUT_MS = 10_000;

let modelsDevCatalog: Promise<ModelsDevCatalog> | null = null;
function fetchModelsDevCatalog(): Promise<ModelsDevCatalog> {
  if (!modelsDevCatalog) {
    modelsDevCatalog = fetch(MODELS_DEV_URL, { signal: AbortSignal.timeout(DISCOVERY_FETCH_TIMEOUT_MS) })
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
async function findModelsDevProvider(
  providerId: string,
  baseUrl: string | undefined,
  kind: ProviderKind
): Promise<ModelsDevProvider | null> {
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
  const byId = catalog[providerId];
  // ollama-native's base_url points at Ollama's native /api, but models.dev's catalog only
  // ever records the /v1 OpenAI-compatible endpoint for a given provider id — same model set,
  // different path, so trust the id match without requiring URL agreement for this kind.
  if (byId && kind === "ollama-native") {
    providerCache.set(providerId, byId);
    return byId;
  }
  // Otherwise only trust the providerId fallback when the catalog entry's `api` URL is unknown
  // or matches base_url — a config.toml id colliding with an unrelated models.dev id (e.g.
  // naming a self-hosted server "openai") would otherwise silently borrow its data.
  if (byId && (!byId.api || !normalized || byId.api.replace(/\/+$/, "") === normalized)) {
    providerCache.set(providerId, byId);
    return byId;
  }
  return null;
}

// models.dev has no entries for locally-run Ollama models (there's no catalog of what's
// pulled on a given machine), so getModelCapabilities() would otherwise return contextLength:
// null for every one of them — which messages.ts treats as "skip all budget/trimming", not as
// an error. That's wrong: a local model has a very real, often small context window (confirmed
// live: lfm2.5:latest ran with a measured 16,384-token window against an 85-tool/~19K-token
// manifest, with zero protection). Ollama's own API exposes two different numbers for this:
//   - /api/ps reports context_length for whatever's ACTUALLY loaded right now — the true
//     runtime window, but only while the model is loaded (empty models[] otherwise).
//   - /api/show reports model_info's architectural max (e.g. 128000) unconditionally, even when
//     unloaded — but Ollama can and does run a model with a smaller window than its architecture
//     supports (num_ctx), so this number can overstate the real budget.
// Prefer /api/ps; fall back to /api/show only when nothing better exists, since a possibly-wrong
// (too large) budget still beats no budget check at all.
export async function ollamaNativeContextLength(baseUrl: string, modelId: string): Promise<number | null> {
  const apiBase = baseUrl.replace(/\/+$/, "");
  try {
    const res = await fetch(`${apiBase}/ps`, { signal: AbortSignal.timeout(5_000) });
    if (res.ok) {
      const data = (await res.json()) as { models?: { model?: string; name?: string; context_length?: number }[] };
      const loaded = data.models?.find((m) => m.model === modelId || m.name === modelId);
      if (typeof loaded?.context_length === "number") return loaded.context_length;
    }
  } catch {
    // Fall through to /api/show.
  }
  try {
    const res = await fetch(`${apiBase}/show`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: modelId }),
      signal: AbortSignal.timeout(5_000),
    });
    if (res.ok) {
      const data = (await res.json()) as { model_info?: Record<string, unknown> };
      for (const [key, value] of Object.entries(data.model_info ?? {})) {
        if (key.endsWith(".context_length") && typeof value === "number") return value;
      }
    }
  } catch {
    // Genuinely undetectable — caller treats this the same as a models.dev miss.
  }
  return null;
}

async function authHeaders(providerId: string): Promise<Record<string, string>> {
  const cfg = await loadConfig();
  const apiKey = await resolveApiKey(cfg.providers?.[providerId]?.api_key_secret);
  return { Authorization: `Bearer ${apiKey}` };
}

// OpenAI-compatible GET /models — Ollama's native /api has no equivalent (its /api/tags lists
// only locally-pulled models, not a cloud provider's full catalog), but Ollama serves the /v1
// shim alongside /api on the same host purely for listing purposes here — this call never goes
// through /v1 for actual inference, only to ask "what models exist".
export async function listModels(providerId: string): Promise<ModelListing[]> {
  const cached = modelListCache.get(providerId);
  if (cached) return cached;

  const cfg = await loadConfig();
  const providerConfig = cfg.providers?.[providerId];
  const baseUrl = providerConfig?.base_url;
  if (!baseUrl) return [];
  const listingBaseUrl =
    providerConfig?.kind === "ollama-native" ? baseUrl.replace(/\/api\/?$/, "/v1") : baseUrl;

  try {
    const headers = await authHeaders(providerId);
    const res = await fetch(`${listingBaseUrl.replace(/\/$/, "")}/models`, {
      headers,
      signal: AbortSignal.timeout(DISCOVERY_FETCH_TIMEOUT_MS),
    });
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
// Clears all three provider-keyed caches, not just the model list: editing base_url or kind
// (e.g. switching a provider's protocol) must also drop the stale models.dev provider match and
// any capabilities already resolved under it, or Settings would keep showing pre-edit data.
export function invalidateModelListCache(providerId: string): void {
  modelListCache.delete(providerId);
  providerCache.delete(providerId);
  for (const key of capabilitiesCache.keys()) {
    if (key.startsWith(`${providerId}:`)) capabilitiesCache.delete(key);
  }
}

export async function getModelCapabilities(providerId: string, modelId: string): Promise<ModelCapabilities> {
  const cacheKey = `${providerId}:${modelId}`;
  const cached = capabilitiesCache.get(cacheKey);
  if (cached) return cached;

  const unknown: ModelCapabilities = { vision: null, contextLength: null, reasoning: null, reasoningEffortOptions: [] };
  const cfg = await loadConfig();
  const providerConfig = cfg.providers?.[providerId];
  const baseUrl = providerConfig?.base_url;
  if (!baseUrl) {
    capabilitiesCache.set(cacheKey, unknown);
    return unknown;
  }

  const provider = await findModelsDevProvider(providerId, baseUrl, providerConfig?.kind ?? "openai-compatible");
  const model = provider?.models?.[modelId];
  let result: ModelCapabilities = model
    ? {
        vision: model.modalities?.input ? model.modalities.input.includes("image") : null,
        contextLength: typeof model.limit?.context === "number" ? model.limit.context : null,
        reasoning: typeof model.reasoning === "boolean" ? model.reasoning : null,
        reasoningEffortOptions: [
          ...new Set((model.reasoning_options ?? []).filter((o) => o.type === "effort").flatMap((o) => o.values ?? [])),
        ],
      }
    : unknown;

  // models.dev never catalogs locally-run models, so a miss here (model undefined) is the
  // expected, common case for ollama-native rather than a genuine "unknown model" — ask Ollama
  // itself instead of leaving contextLength null (see ollamaNativeContextLength's comment).
  //
  // Deliberately NOT cached below (early return, bypassing capabilitiesCache entirely) — unlike
  // a models.dev-sourced result (static for the process's life), this one is a live snapshot of
  // Ollama's own state, which genuinely changes: /api/ps only reports a number while the model is
  // actually loaded, so the very first check (before any inference has run) falls through to
  // /api/show's ARCHITECTURAL max — confirmed live to be wildly larger than reality for a real
  // model (qwen3.5:4b: 262144 architectural vs. 32768 actually configured). Caching that
  // overestimate forever would silently disable the over-budget check for the rest of the
  // process's life the moment the model happened to be unloaded on the first check — exactly the
  // failure this whole fallback exists to prevent. Re-probing (two fast localhost calls) on every
  // lookup instead means each turn sees whatever's actually true right now.
  if (!model && providerConfig?.kind === "ollama-native") {
    const contextLength = await ollamaNativeContextLength(baseUrl, modelId);
    return contextLength !== null ? { ...unknown, contextLength } : unknown;
  }

  capabilitiesCache.set(cacheKey, result);
  return result;
}

// The single entry point for "does this model accept image input". No hardcoded
// prefix-list fallback: undetected genuinely means "no vision" here, not "guess."
export async function supportsVision(providerId: string, model: string): Promise<boolean> {
  return (await getModelCapabilities(providerId, model)).vision === true;
}
