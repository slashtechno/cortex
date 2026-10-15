// pi-ai model access built from config.toml's providers. Models register lazily, the first time a chat uses one.
import { createModels, createProvider, type Model, type Models } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { loadConfig } from "../../config/load.ts";
import { isOllamaKind, type ProviderKind } from "@cortex/shared";
import { providerKind } from "../../config/types.ts";
import { getModelCapabilities } from "../../models/discovery.ts";
import { resolveApiKey } from "../../models/resolveApiKey.ts";
import type { ModelRef } from "../port.ts";

const FALLBACK_CONTEXT_WINDOW = 65_536;

interface ModelCatalog {
  models: Models;
  // Makes the model known to `models`; call before a conversation uses it.
  ensure(ref: ModelRef): Promise<{ contextWindow: number }>;
}

// Ollama's native base URL ends in /api; its OpenAI-compatible endpoint is the same host at /v1.
function openAiBaseUrl(baseUrl: string, kind: ProviderKind): string {
  return isOllamaKind(kind) ? baseUrl.replace(/\/api\/?$/, "/v1") : baseUrl;
}

export function createCortexModelCatalog(): ModelCatalog {
  const models = createModels();
  const known = new Map<string, Map<string, Model<"openai-completions">>>();
  const built = new Map<string, string>();

  return {
    models,
    async ensure(ref) {
      const cfg = await loadConfig();
      const conf = cfg.providers?.[ref.provider];
      if (!conf) throw new Error(`Unknown provider: ${ref.provider}`);
      const kind = providerKind(ref.provider, conf);
      const baseUrl = openAiBaseUrl(conf.base_url, kind);
      const caps = await getModelCapabilities(ref.provider, ref.model);
      const contextWindow = conf.context_length ?? caps.contextLength ?? FALLBACK_CONTEXT_WINDOW;

      let byId = known.get(ref.provider);
      if (!byId) known.set(ref.provider, (byId = new Map()));
      const model: Model<"openai-completions"> = {
        id: ref.model,
        name: ref.model,
        api: "openai-completions",
        provider: ref.provider,
        baseUrl,
        reasoning: caps.reasoning ?? false,
        input: caps.vision ? ["text", "image"] : ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow,
        maxTokens: cfg.model?.max_tokens ?? 16_384,
        compat: { supportsDeveloperRole: false, supportsReasoningEffort: caps.reasoning === true },
      };
      byId.set(ref.model, model);

      // Rebuild the provider only when something about it changed.
      const signature = JSON.stringify([baseUrl, conf.api_key_secret, [...byId.entries()].map(([id, m]) => [id, m.contextWindow, m.reasoning, m.input])]);
      if (built.get(ref.provider) !== signature) {
        models.setProvider(
          createProvider({
            id: ref.provider,
            name: conf.label ?? ref.provider,
            baseUrl,
            // The key is read at each request, so a rotated vault secret applies at once.
            auth: { apiKey: { name: conf.label ?? ref.provider, resolve: async () => ({ auth: { apiKey: await resolveApiKey(conf.api_key_secret) } }) } },
            models: [...byId.values()],
            api: openAICompletionsApi(),
          })
        );
        built.set(ref.provider, signature);
      }
      return { contextWindow };
    },
  };
}
