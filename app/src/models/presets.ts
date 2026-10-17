// The one place provider seed values live. config.toml ships no providers; a preset button in Settings adds one,
// and the first provider added also becomes the default model. Which presets exist is listed in shared/src/providers.ts.
import { PROVIDER_PRESETS, type PresetId } from "@cortex/shared";
import { loadConfig, updateConfigOverride } from "../config/load.ts";
import { defaultOllamaServerUrl, ollamaApiUrl, ollamaReachable } from "./ollama.ts";
import { listModels } from "./list.ts";
import { saveProvider, type ProviderInput } from "./registry.ts";

interface PresetSeed {
  provider: () => ProviderInput & { base_url: string };
  /** Default model for a fresh install; absent means the first model the server lists. */
  defaultModel?: string;
  /** Server root that must answer before the provider is saved. */
  probe?: () => string;
}

// 32k matches Ollama's own default window; a smaller num_ctx truncates silently (docs/operations.md).
const localOllama = (serverUrl: () => string): PresetSeed => ({
  provider: () => ({ base_url: ollamaApiUrl(serverUrl()), context_length: 32768 }),
  probe: serverUrl,
});

const SEEDS: Record<PresetId, PresetSeed> = {
  ollama: localOllama(defaultOllamaServerUrl),
  // The `ollama` service of `docker compose --profile ollama`, reachable from the app container by service name.
  "ollama-compose": localOllama(() => "http://ollama:11434"),
  "ollama-cloud": {
    provider: () => ({ base_url: "https://ollama.com/api", api_key_secret: "LLM_API_KEY" }),
    defaultModel: "deepseek-v4.1-flash",
  },
};

export class PresetUnavailable extends Error {}

/** Saves the preset as a provider, and as the default model when none is set yet. */
export async function addPreset(id: PresetId): Promise<void> {
  const seed = SEEDS[id];
  const meta = PROVIDER_PRESETS.find((p) => p.id === id)!;
  const probe = seed.probe?.();
  if (probe && !(await ollamaReachable(probe))) throw new PresetUnavailable(`No ${meta.label} answered at ${probe}. Start it, then try again.`);
  await saveProvider(id, { ...seed.provider(), label: meta.label, kind: meta.kind });
  const current = (await loadConfig()).model;
  if (current?.provider) return;
  const name = current?.name ?? seed.defaultModel ?? (await listModels(id))[0]?.id;
  if (name) await updateConfigOverride({ model: { provider: id, name } });
}
