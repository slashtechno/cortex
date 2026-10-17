import { isOllamaKind } from "@cortex/shared";
import { loadConfig } from "../config/load.ts";
import { providerKind } from "../config/types.ts";
import { ollamaModelIds } from "./ollama.ts";
import { resolveApiKey } from "./resolveApiKey.ts";
import { DISCOVERY_FETCH_TIMEOUT_MS } from "./modelsDev.ts";

export interface ModelListing {
  id: string;
}

// Ollama providers list from /api/tags; others from the OpenAI-compatible GET /models.
// Never cached: only the model pickers ask, and a model pulled or added since must show at once.
export async function listModels(providerId: string): Promise<ModelListing[]> {
  const cfg = await loadConfig();
  const providerConfig = cfg.providers?.[providerId];
  const baseUrl = providerConfig?.base_url;
  if (!baseUrl) return [];
  const apiKey = await resolveApiKey(providerConfig?.api_key_secret);
  if (isOllamaKind(providerKind(providerId, providerConfig))) {
    const ids = (await ollamaModelIds(baseUrl, apiKey)) ?? [];
    return ids.map((id) => ({ id }));
  }

  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(DISCOVERY_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`${res.status}`);
    const body = (await res.json()) as { data?: { id: string }[] };
    return (body.data ?? []).map((m) => ({ id: m.id }));
  } catch {
    return [];
  }
}
