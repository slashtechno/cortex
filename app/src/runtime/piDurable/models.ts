// pi-ai model access built from config.toml's providers. Models register lazily, the first time a chat uses one.
import { createModels, createProvider, type Api, type Model, type Models } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { loadConfig } from "../../config/load.ts";
import { isOllamaKind, type ProviderKind } from "@cortex/shared";
import { sendsNumCtx } from "../../models/ollama.ts";
import { providerKind } from "../../config/types.ts";
import { getModelCapabilities } from "../../models/discovery.ts";
import { resolveApiKey } from "../../models/resolveApiKey.ts";
import type { ModelRef } from "../port.ts";
import { OLLAMA_CHAT_API, ollamaChatApi } from "./ollamaChat.ts";

const FALLBACK_CONTEXT_WINDOW = 65_536;

interface ModelCatalog {
  models: Models;
  // Makes the model known to `models`; call before a conversation uses it.
  ensure(ref: ModelRef): Promise<{ contextWindow: number }>;
}

export function createCortexModelCatalog(): ModelCatalog {
  const models = createModels();
  const known = new Map<string, Map<string, Model<Api>>>();
  const built = new Map<string, string>();

  return {
    models,
    async ensure(ref) {
      const cfg = await loadConfig();
      const conf = cfg.providers?.[ref.provider];
      if (!conf) throw new Error(`Unknown provider: ${ref.provider}`);
      const kind = providerKind(ref.provider, conf);
      const native = isOllamaKind(kind);
      const baseUrl = conf.base_url;
      const caps = await getModelCapabilities(ref.provider, ref.model);
      const contextWindow = conf.context_length ?? caps.contextLength ?? FALLBACK_CONTEXT_WINDOW;

      let byId = known.get(ref.provider);
      if (!byId) known.set(ref.provider, (byId = new Map()));
      const model: Model<Api> = {
        id: ref.model,
        name: ref.model,
        api: native ? OLLAMA_CHAT_API : "openai-completions",
        provider: ref.provider,
        baseUrl,
        reasoning: caps.reasoning ?? false,
        input: caps.vision ? ["text", "image"] : ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow,
        maxTokens: cfg.model?.max_tokens ?? 16_384,
        // Named levels (gpt-oss) go to Ollama as the same word; binary-thinking models list none.
        ...(native && caps.reasoningEffortOptions.length ? { thinkingLevelMap: Object.fromEntries(caps.reasoningEffortOptions.map((l) => [l, l])) } : {}),
        ...(native ? {} : { compat: { supportsDeveloperRole: false, supportsReasoningEffort: caps.reasoning === true } }),
      };
      byId.set(ref.model, model);

      // Rebuild the provider only when something about it changed.
      const numCtx = sendsNumCtx(kind) ? conf.context_length : undefined;
      const signature = JSON.stringify([kind, baseUrl, numCtx, conf.api_key_secret, [...byId.entries()].map(([id, m]) => [id, m.contextWindow, m.reasoning, m.input, m.thinkingLevelMap])]);
      if (built.get(ref.provider) !== signature) {
        models.setProvider(
          createProvider({
            id: ref.provider,
            name: conf.label ?? ref.provider,
            baseUrl,
            // The key is read at each request, so a rotated vault secret applies at once.
            auth: { apiKey: { name: conf.label ?? ref.provider, resolve: async () => ({ auth: { apiKey: await resolveApiKey(conf.api_key_secret) } }) } },
            models: [...byId.values()],
            api: native ? ollamaChatApi({ numCtx }) : openAICompletionsApi(),
          })
        );
        built.set(ref.provider, signature);
      }
      return { contextWindow };
    },
  };
}
