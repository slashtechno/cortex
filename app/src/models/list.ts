import { isOllamaKind } from "@cortex/shared";
import { loadConfig } from "../config/load.ts";
import { providerKind } from "../config/types.ts";
import { ollamaModelIds } from "./ollama.ts";
import { resolveApiKey } from "./resolveApiKey.ts";
import { DISCOVERY_FETCH_TIMEOUT_MS } from "./modelsDev.ts";

export interface ModelListing {
  id: string;
}

// Failures are cached too: this runs on every loop iteration, so an uncached failed probe
// would be a network round trip per turn.
const modelListCache = new Map<string, ModelListing[]>();

export function forgetModelList(providerId: string): void {
  modelListCache.delete(providerId);
}

// Ollama providers list from /api/tags; others from the OpenAI-compatible GET /models.
export async function listModels(providerId: string): Promise<ModelListing[]> {
  const cached = modelListCache.get(providerId);
  if (cached) return cached;

  const cfg = await loadConfig();
  const providerConfig = cfg.providers?.[providerId];
  const baseUrl = providerConfig?.base_url;
  if (!baseUrl) return [];
  const apiKey = await resolveApiKey(providerConfig?.api_key_secret);
  if (isOllamaKind(providerKind(providerId, providerConfig))) {
    const ids = (await ollamaModelIds(baseUrl, apiKey)) ?? [];
    const models = ids.map((id) => ({ id }));
    modelListCache.set(providerId, models);
    return models;
  }

  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(DISCOVERY_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`${res.status}`);
    const body = (await res.json()) as { data?: { id: string }[] };
    const models = (body.data ?? []).map((m) => ({ id: m.id }));
    modelListCache.set(providerId, models);
    return models;
  } catch {
    modelListCache.set(providerId, []);
    return [];
  }
}
