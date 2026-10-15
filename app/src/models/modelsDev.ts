// models.dev catalog (https://models.dev/api.json), keyed like config.toml's provider ids. A
// provider or model missing from it means "unknown", never an error.
import { isOllamaKind } from "@cortex/shared";
import type { ProviderKind } from "../config/types.ts";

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

// Without a timeout a hung connection would leave the cached promise pending forever.
export const DISCOVERY_FETCH_TIMEOUT_MS = 10_000;

let catalog: Promise<ModelsDevCatalog> | null = null;

// Fetched on first use. A failure is not cached, so the next lookup retries.
function fetchCatalog(): Promise<ModelsDevCatalog> {
  if (!catalog) {
    catalog = fetch(MODELS_DEV_URL, { signal: AbortSignal.timeout(DISCOVERY_FETCH_TIMEOUT_MS) })
      .then((res) => {
        if (!res.ok) throw new Error(`${res.status}`);
        return res.json() as Promise<ModelsDevCatalog>;
      })
      .catch(() => {
        catalog = null;
        return {};
      });
  }
  return catalog;
}

// Only hits are cached: a miss can mean "not in the catalog" or "the fetch failed".
const providerCache = new Map<string, ModelsDevProvider>();

export function forgetModelsDevProvider(providerId: string): void {
  providerCache.delete(providerId);
}

const trimSlashes = (url: string) => url.replace(/\/+$/, "");

// Matches on base_url first, since provider keys in config.toml are user-renamable.
export async function findModelsDevProvider(
  providerId: string,
  baseUrl: string | undefined,
  kind: ProviderKind
): Promise<ModelsDevProvider | null> {
  const cached = providerCache.get(providerId);
  if (cached) return cached;

  const all = await fetchCatalog();
  const normalized = baseUrl && trimSlashes(baseUrl);
  const remember = (provider: ModelsDevProvider) => {
    providerCache.set(providerId, provider);
    return provider;
  };
  if (normalized) {
    for (const provider of Object.values(all)) {
      if (provider.api && trimSlashes(provider.api) === normalized) return remember(provider);
    }
  }
  const byId = all[providerId];
  if (!byId) return null;
  // An Ollama provider's base_url is Ollama's /api, but the catalog records only the /v1 endpoint for
  // the same model set, so the id match is trusted without URL agreement.
  if (isOllamaKind(kind)) return remember(byId);
  // Otherwise the id match needs a matching or unknown `api`, so a self-hosted server named
  // "openai" does not borrow the real OpenAI entry.
  if (!byId.api || !normalized || trimSlashes(byId.api) === normalized) return remember(byId);
  return null;
}
