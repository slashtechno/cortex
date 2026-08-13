import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { resolveApiKey } from "./resolveApiKey.ts";
import { loadConfig } from "../config/load.ts";

// One provider entry per provider-id, config.toml-backed (base config.toml
// ships "ollama-cloud" as the default, data/config.toml can add/override
// more — see routes/settings.ts's PUT /providers/:id). Session state carries
// {provider, model} (see shared/src/types.ts's Session), resolved here at
// call time — this is the whole "provider-agnostic, runtime-switchable per
// session" mechanism, same shape as the old per-session model picker.
// Ollama Cloud isn't special-cased beyond being the shipped default entry —
// every provider (including it) is just an OpenAI-compatible base_url, each
// with its OWN vault secret (api_key_secret), since one provider's key
// isn't a credential another provider would accept.
export interface ProviderEntry {
  id: string;
  base_url: string;
  label?: string;
  api_key_secret?: string;
}

export async function listProviders(): Promise<ProviderEntry[]> {
  const cfg = await loadConfig();
  return Object.entries(cfg.providers ?? {}).map(([id, p]) => ({ id, ...p }));
}

export async function resolveModel(providerId: string, modelId: string): Promise<LanguageModel> {
  const cfg = await loadConfig();
  const config = cfg.providers?.[providerId];
  if (!config) throw new Error(`Unknown provider: ${providerId}`);
  if (!config.api_key_secret) {
    throw new Error(
      `Provider "${providerId}" has no api_key_secret configured — set one in ` +
        `config.toml's [providers.${providerId}] table (or data/config.toml's override) ` +
        `and add that key under Vault.`
    );
  }

  const apiKey = await resolveApiKey(config.api_key_secret);
  const provider = createOpenAICompatible({
    name: providerId,
    apiKey,
    baseURL: config.base_url,
  });
  return provider(modelId);
}
