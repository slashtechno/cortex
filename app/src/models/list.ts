import { loadConfig } from "../config/load.ts";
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

// OpenAI-compatible GET /models. Ollama's native /api/tags lists only pulled models, so
// ollama-native providers list through the /v1 shim on the same host (never used for inference).
export async function listModels(providerId: string): Promise<ModelListing[]> {
  const cached = modelListCache.get(providerId);
  if (cached) return cached;

  const cfg = await loadConfig();
  const providerConfig = cfg.providers?.[providerId];
  const baseUrl = providerConfig?.base_url;
  if (!baseUrl) return [];
  const listingBaseUrl = providerConfig?.kind === "ollama-native" ? baseUrl.replace(/\/api\/?$/, "/v1") : baseUrl;

  try {
    const apiKey = await resolveApiKey(providerConfig?.api_key_secret);
    const res = await fetch(`${listingBaseUrl.replace(/\/$/, "")}/models`, {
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
