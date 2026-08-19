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

// Reasoning-effort passthrough is shaped differently per protocol: OpenAI-compatible endpoints
// take an effort-level string (reasoningEffort) directly. Ollama's native /api/chat ALSO accepts
// a string level ("low"/"medium"/"high"/"max") for `think`, not just a boolean — but
// ollama-ai-provider-v2's own providerOptions schema types `think` as boolean-only and
// zod-validates it, so a string here would fail before ever reaching the wire. This sets
// `think: true` purely as a marker the request actually carries "thinking should be on" —
// resolveModel's custom fetch (below) intercepts the outgoing request and swaps that boolean
// back out for the real effort string, restoring the level ollama-ai-provider-v2 would otherwise
// flatten. Centralized here (rather than left in run/loop.ts, hardcoded to one provider's option
// namespace) so a new kind only needs a new case in this switch.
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

// See buildReasoningProviderOptions's comment: ollama-ai-provider-v2 only lets `think` be a
// boolean through its own providerOptions validation, but Ollama's native /api/chat accepts a
// string effort level too. This fetch wrapper is the bypass — it never touches the package's
// TypeScript surface or its zod schema, it just rewrites the JSON body of the one request that
// already contains `think: true` (set by buildReasoningProviderOptions above) before it goes
// over the wire, restoring the real level. GET requests (e.g. a model-listing call) and any
// request without a `think` field pass through untouched.
// Typed as a plain function, not `typeof fetch` — Bun's global fetch type carries a static
// `preconnect` method that a plain arrow function can't structurally satisfy; cast at the one
// call site that hands this to createOllama's `fetch` option instead.
function ollamaThinkLevelFetch(reasoningEffort: string) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (typeof init?.body === "string") {
      try {
        const body = JSON.parse(init.body);
        // Only the exact marker buildReasoningProviderOptions sets (think: true) is rewritten —
        // resolveOllamaThinkFlag also puts think: false in every no-effort request body, and
        // that must never be coerced into "thinking enabled at some level".
        if (body.think === true) {
          body.think = reasoningEffort;
          return fetch(input, { ...init, body: JSON.stringify(body) });
        }
      } catch {
        // Not a JSON body — nothing to rewrite.
      }
    }
    return fetch(input, init);
  };
}

export async function resolveModel(
  providerId: string,
  modelId: string,
  reasoningEffort?: string
): Promise<{ model: LanguageModel; kind: ProviderKind }> {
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
      const provider = createOllama({
        baseURL: config.base_url,
        headers: { Authorization: `Bearer ${apiKey}` },
        fetch: reasoningEffort ? (ollamaThinkLevelFetch(reasoningEffort) as typeof fetch) : undefined,
      });
      return { model: provider(modelId), kind };
    }
  }
}
