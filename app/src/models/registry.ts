import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createOllama } from "ollama-ai-provider-v2";
import { extractReasoningMiddleware, streamText, wrapLanguageModel, type LanguageModel } from "ai";
import { resolveApiKey } from "./resolveApiKey.ts";
import { loadConfig } from "../config/load.ts";
import { DEFAULT_PROVIDER_KIND, type ProviderConfig, type ProviderKind } from "../config/types.ts";

// streamText's providerOptions type, taken from its signature (@ai-sdk/provider-utils is not a direct dependency).
type ProviderOptions = NonNullable<Parameters<typeof streamText>[0]>["providerOptions"];

export type { ProviderKind } from "../config/types.ts";

export interface ProviderEntry extends ProviderConfig {
  id: string;
}

export async function listProviders(): Promise<ProviderEntry[]> {
  const cfg = await loadConfig();
  return Object.entries(cfg.providers ?? {}).map(([id, p]) => ({ id, ...p }));
}

export async function getProviderKind(providerId: string): Promise<ProviderKind> {
  const cfg = await loadConfig();
  return cfg.providers?.[providerId]?.kind ?? DEFAULT_PROVIDER_KIND;
}

// Reasoning effort is shaped per protocol. OpenAI-compatible endpoints take a level string.
// Ollama's native API also takes a level string for `think`, but ollama-ai-provider-v2 validates
// `think` as boolean, so this sets `think: true` as a marker and ollamaThinkLevelFetch swaps the
// real level back into the request body.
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

// Shapes every request sent to an Ollama server, so each role (chat, classifier, titles) sends the
// same runner options: a request with a different num_ctx makes Ollama reload the model and drop its cache.
// Typed as a plain function: Bun's `typeof fetch` carries a static `preconnect` that an arrow
// function cannot satisfy, so the call site casts.
function ollamaRequestFetch(opts: { reasoningEffort?: string; numCtx?: number }) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (typeof init?.body === "string") {
      try {
        const body = JSON.parse(init.body);
        let changed = false;
        // Only the `think: true` marker is rewritten; `think: false` must stay off.
        if (opts.reasoningEffort && body.think === true) {
          body.think = opts.reasoningEffort;
          changed = true;
        }
        if (opts.numCtx) {
          body.options = { ...body.options, num_ctx: opts.numCtx };
          changed = true;
        }
        if (changed) return fetch(input, { ...init, body: JSON.stringify(body) });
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
  const apiKey = await resolveApiKey(config.api_key_secret);
  const kind = config.kind ?? DEFAULT_PROVIDER_KIND;
  switch (kind) {
    case "openai-compatible": {
      const provider = createOpenAICompatible({ name: providerId, apiKey, baseURL: config.base_url });
      return { model: provider(modelId), kind };
    }
    case "ollama-native": {
      const provider = createOllama({
        baseURL: config.base_url,
        headers: config.api_key_secret ? { Authorization: `Bearer ${apiKey}` } : undefined,
        fetch: ollamaRequestFetch({ reasoningEffort, numCtx: config.context_length }) as typeof fetch,
      });
      // Some Ollama models write their reasoning into the reply as <think>…</think> when no `think`
      // level is requested; move it to the reasoning channel so it is neither shown as the answer nor replayed.
      const model = wrapLanguageModel({
        model: provider(modelId),
        middleware: extractReasoningMiddleware({ tagName: "think" }),
      });
      return { model, kind };
    }
  }
}
