// Model capabilities (vision, context window, reasoning) from models.dev, with Ollama's own API
// for local models. Unknown is null, not false: run/tokenBudget.ts skips the history budget check when the
// context window is unknown, and supportsVision() treats unknown as "no".
import { loadConfig } from "../config/load.ts";
import { isOllamaKind } from "@cortex/shared";
import { providerKind } from "../config/types.ts";
import { findModelsDevProvider, forgetModelsDevProvider } from "./modelsDev.ts";
import { forgetModelList } from "./list.ts";
import { forgetProfileSizes } from "./profiles.ts";
import { ollamaModelFacts, ollamaNativeContextLength } from "./ollama.ts";
import { resolveApiKey } from "./resolveApiKey.ts";

export { listModels, type ModelListing } from "./list.ts";
export { ollamaNativeContextLength } from "./ollama.ts";

interface ModelCapabilities {
  vision: boolean | null;
  contextLength: number | null;
  reasoning: boolean | null;
  // Valid reasoning-effort values for this model; varies per model, so never a fixed enum.
  reasoningEffortOptions: string[];
}

// Failures are cached too: buildMessages() asks on every loop iteration.
const capabilitiesCache = new Map<string, ModelCapabilities>();


// Call when a provider's config changes, or a cached result (e.g. from a base_url typo) would
// outlive the fix until restart. Clears the model list, the models.dev match and capabilities.
export function invalidateModelListCache(providerId: string): void {
  forgetModelList(providerId);
  forgetModelsDevProvider(providerId);
  forgetProfileSizes(providerId);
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

  // An explicit window is authoritative: it is what the server was started with.
  const configured = providerConfig?.context_length;
  const kind = providerKind(providerId, providerConfig);
  const provider = await findModelsDevProvider(providerId, baseUrl, kind);
  const model = provider?.models?.[modelId];

  // Not cached: unlike a models.dev result, this reflects Ollama's live state. The first lookup
  // can run before the model loads and see /api/show's architectural maximum (observed 262144
  // against 32768 configured); caching that would disable the over-budget check for the process.
  if (!model && isOllamaKind(kind)) {
    const apiKey = await resolveApiKey(providerConfig?.api_key_secret);
    const [contextLength, facts] = await Promise.all([configured ?? ollamaNativeContextLength(baseUrl, modelId, apiKey), ollamaModelFacts(baseUrl, modelId, apiKey)]);
    // Ollama reports thinking and vision itself, which models.dev has no entry for.
    return { vision: facts?.vision ?? null, contextLength, reasoning: facts?.reasoning ?? null, reasoningEffortOptions: facts?.thinkingLevels ?? [] };
  }

  const result: ModelCapabilities = model
    ? {
        vision: model.modalities?.input ? model.modalities.input.includes("image") : null,
        contextLength: configured ?? (typeof model.limit?.context === "number" ? model.limit.context : null),
        reasoning: typeof model.reasoning === "boolean" ? model.reasoning : null,
        reasoningEffortOptions: [
          ...new Set((model.reasoning_options ?? []).filter((o) => o.type === "effort").flatMap((o) => o.values ?? [])),
        ],
      }
    : { ...unknown, contextLength: configured ?? null };
  capabilitiesCache.set(cacheKey, result);
  return result;
}

export async function supportsVision(providerId: string, model: string): Promise<boolean> {
  return (await getModelCapabilities(providerId, model)).vision === true;
}
