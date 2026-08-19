import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createOllama } from "ollama-ai-provider-v2";
import { streamText, type LanguageModel } from "ai";

// streamText's own providerOptions parameter type — not re-exported by "ai" under its own name,
// and @ai-sdk/provider-utils (which declares it) isn't a direct dependency here, so this pulls
// it out via the function signature instead of adding an import for a type alone.
type ProviderOptions = NonNullable<Parameters<typeof streamText>[0]>["providerOptions"];
import { resolveApiKey } from "./resolveApiKey.ts";
import { loadConfig } from "../config/load.ts";

// The wire protocol used to talk to a provider's base_url — not every provider is
// OpenAI-compatible-shaped (Ollama's native /api/chat parses model-specific tool-call
// formats, like MiniMax's XML syntax, server-side; its /v1 shim does not). Add a new
// variant here (plus a case in resolveModel's switch) to support another protocol —
// this is meant to stay a small enum, not grow into a plugin system.
export type ProviderKind = "openai-compatible" | "ollama-native";

// One provider entry per provider-id, config.toml-backed. `kind` defaults to
// "openai-compatible" when absent so every entry written before this field
// existed keeps working unchanged.
export interface ProviderEntry {
  id: string;
  base_url: string;
  label?: string;
  api_key_secret?: string;
  kind?: ProviderKind;
}

export async function listProviders(): Promise<ProviderEntry[]> {
  const cfg = await loadConfig();
  return Object.entries(cfg.providers ?? {}).map(([id, p]) => ({ id, ...p }));
}

export async function getProviderKind(providerId: string): Promise<ProviderKind> {
  const cfg = await loadConfig();
  return cfg.providers?.[providerId]?.kind ?? "openai-compatible";
}

// Reasoning-effort passthrough is shaped differently per protocol: OpenAI-compatible
// endpoints take an effort-level string (reasoningEffort), while Ollama's native API
// only exposes an on/off `think` boolean (see ollama-ai-provider-v2's
// OllamaProviderOptions) — there's no effort-level concept to map onto. Any effort
// value at all enables thinking under that kind; the string itself is otherwise
// ignored there. Centralized here (rather than left in run/loop.ts, hardcoded to one
// provider's option namespace) so a new kind only needs a new case in this switch.
export function buildReasoningProviderOptions(
  kind: ProviderKind,
  reasoningEffort: string | undefined
): ProviderOptions | undefined {
  if (!reasoningEffort) return undefined;
  switch (kind) {
    case "openai-compatible":
      return { openaiCompatible: { reasoningEffort } };
    case "ollama-native":
      return { ollama: { think: true } };
  }
}

export async function resolveModel(providerId: string, modelId: string): Promise<{ model: LanguageModel; kind: ProviderKind }> {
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
  const kind = config.kind ?? "openai-compatible";
  switch (kind) {
    case "openai-compatible": {
      const provider = createOpenAICompatible({ name: providerId, apiKey, baseURL: config.base_url });
      return { model: provider(modelId), kind };
    }
    case "ollama-native": {
      const provider = createOllama({ baseURL: config.base_url, headers: { Authorization: `Bearer ${apiKey}` } });
      return { model: provider(modelId), kind };
    }
  }
}
