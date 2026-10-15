// How Cortex talks to a provider's base_url. Ollama's local and cloud APIs share a wire format today but are separate kinds, so a divergence is a change in one place.
export const PROVIDER_KINDS = ["openai-compatible", "ollama-local", "ollama-cloud"] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export const isOllamaKind = (kind: ProviderKind | undefined): kind is "ollama-local" | "ollama-cloud" => kind === "ollama-local" || kind === "ollama-cloud";
