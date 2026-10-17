// How Cortex talks to a provider's base_url. Ollama's local and cloud APIs share a wire format today but are separate kinds, so a divergence is a change in one place.
export const PROVIDER_KINDS = ["openai-compatible", "ollama-local", "ollama-cloud"] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

// Providers offered by a one-click button. The seed values (URLs, secret names) live server-side in app/src/models/presets.ts, keyed by these ids.
export const PROVIDER_PRESETS = [
  { id: "ollama", label: "Ollama (local)", kind: "ollama-local" },
  { id: "ollama-compose", label: "Ollama (compose)", kind: "ollama-local" },
  { id: "ollama-cloud", label: "Ollama Cloud", kind: "ollama-cloud" },
] as const satisfies readonly { id: string; label: string; kind: ProviderKind }[];
export type PresetId = (typeof PROVIDER_PRESETS)[number]["id"];
export const isPresetId = (id: string): id is PresetId => PROVIDER_PRESETS.some((p) => p.id === id);

// The decision model auto mode asks, per Ollama kind: tev1 is small enough for a laptop, clef is the hosted one.
export const DEFAULT_DECISION_MODEL = { "ollama-local": "tev1", "ollama-cloud": "clef:cloud" } as const satisfies Record<"ollama-local" | "ollama-cloud", string>;

export const isOllamaKind = (kind: ProviderKind | undefined): kind is "ollama-local" | "ollama-cloud" => kind === "ollama-local" || kind === "ollama-cloud";
