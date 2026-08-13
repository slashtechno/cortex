import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { resolveApiKey } from "./resolveApiKey.ts";

// One provider config per provider-id. Session state carries {provider,
// model} (see shared/src/types.ts's Session), resolved here at call time —
// this is the whole "provider-agnostic, runtime-switchable per session"
// mechanism, same shape as the old per-session model picker.
interface ProviderConfig {
  baseURL: string;
}

const PROVIDERS: Record<string, ProviderConfig> = {
  "ollama-cloud": { baseURL: "https://ollama.com/v1" },
};

export function listProviders(): string[] {
  return Object.keys(PROVIDERS);
}

export async function resolveModel(providerId: string, modelId: string): Promise<LanguageModel> {
  const config = PROVIDERS[providerId];
  if (!config) throw new Error(`Unknown provider: ${providerId}`);

  const apiKey = await resolveApiKey(config.baseURL);
  const provider = createOpenAICompatible({
    name: providerId,
    apiKey,
    baseURL: config.baseURL,
  });
  return provider(modelId);
}
