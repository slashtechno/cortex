import { defaultOllamaServerUrl } from "./ollama.ts";
import type { ProviderEntry } from "./registry.ts";

// Providers offered by a one-click button instead of shipping in config.toml (which holds the always-present defaults).
export const LOCAL_OLLAMA_ID = "ollama";

export function localOllamaPreset(): { serverUrl: string; entry: Omit<ProviderEntry, "id"> } {
  const serverUrl = defaultOllamaServerUrl().replace(/\/+$/, "");
  // 32k matches Ollama's own default window; a smaller num_ctx truncates silently (docs/operations.md).
  return { serverUrl, entry: { label: "Ollama (local)", kind: "ollama-local", base_url: `${serverUrl}/api`, context_length: 32768 } };
}
