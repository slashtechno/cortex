// Ollama's native API, for what models.dev cannot know about locally pulled models:
//   /api/ps reports the context window actually loaded right now (only while the model is loaded).
//   /api/show reports the architectural maximum, which can overstate the real num_ctx, plus size and capabilities.
import type { ProviderKind } from "@cortex/shared";

const TIMEOUT_MS = 5_000;

export interface OllamaModelFacts {
  /** Architectural maximum; the loaded window is separate (see ollamaNativeContextLength). */
  contextLength: number | null;
  /** Parameter count in billions, or null when Ollama does not say. */
  parameterBillions: number | null;
  vision: boolean;
  /** The model can think at all. */
  reasoning: boolean;
  /** Named levels the model accepts; empty for on/off-only models. */
  thinkingLevels: string[];
}

interface ShowResponse {
  model_info?: Record<string, unknown>;
  details?: { parameter_size?: string };
  capabilities?: string[];
  thinking?: { values?: unknown[] };
}

/** The Ollama server this deployment reaches: the host's under compose (CORTEX_OLLAMA_URL), else localhost. */
export const defaultOllamaServerUrl = () => process.env.CORTEX_OLLAMA_URL ?? "http://localhost:11434";

/** Whether an Ollama server answers at `serverUrl` (its root, without /api). */
export async function ollamaReachable(serverUrl: string): Promise<boolean> {
  return (await getJson(`${trimSlashes(serverUrl)}/api/tags`, {})) !== null;
}

const trimSlashes = (url: string) => url.replace(/\/+$/, "");

/** A provider's base_url (the native API, ending /api) from its server root, and back: System One lives at the root. */
export const ollamaApiUrl = (serverUrl: string) => `${trimSlashes(serverUrl)}/api`;
export const ollamaServerUrl = (apiUrl: string) => trimSlashes(apiUrl).replace(/\/api$/, "");

async function getJson<T>(url: string, init: RequestInit & { apiKey?: string }): Promise<T | null> {
  try {
    const { apiKey, ...rest } = init;
    const res = await fetch(url, { ...rest, headers: { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/** "5.1B" or "307.58M" as billions. */
export function parseParameterSize(size: string | undefined): number | null {
  const m = /^([\d.]+)\s*([KMBT])$/i.exec(size?.trim() ?? "");
  if (!m) return null;
  const scale = { K: 1e-6, M: 1e-3, B: 1, T: 1e3 }[m[2]!.toUpperCase() as "K" | "M" | "B" | "T"];
  return Number(m[1]) * scale;
}

// Not cached: the architectural maximum is read before the model loads, and a cached early reading would outlive the real window.
export async function ollamaModelFacts(baseUrl: string, modelId: string, apiKey?: string): Promise<OllamaModelFacts | null> {
  const data = await getJson<ShowResponse>(`${trimSlashes(baseUrl)}/show`, { method: "POST", body: JSON.stringify({ model: modelId }), apiKey });
  if (!data) return null;
  const contextEntry = Object.entries(data.model_info ?? {}).find(([k, v]) => k.endsWith(".context_length") && typeof v === "number");
  const facts: OllamaModelFacts = {
    contextLength: contextEntry ? (contextEntry[1] as number) : null,
    parameterBillions: parseParameterSize(data.details?.parameter_size),
    vision: data.capabilities?.includes("vision") ?? false,
    reasoning: data.capabilities?.includes("thinking") ?? false,
    thinkingLevels: (data.thinking?.values ?? []).filter((v): v is string => typeof v === "string"),
  };
  return facts;
}

/** Prefers /api/ps (the real window); falls back to /api/show, since an overstated budget beats no budget check. */
export async function ollamaNativeContextLength(baseUrl: string, modelId: string, apiKey?: string): Promise<number | null> {
  const ps = await getJson<{ models?: { model?: string; name?: string; context_length?: number }[] }>(`${trimSlashes(baseUrl)}/ps`, { apiKey });
  const loaded = ps?.models?.find((m) => m.model === modelId || m.name === modelId);
  if (typeof loaded?.context_length === "number") return loaded.context_length;
  return (await ollamaModelFacts(baseUrl, modelId, apiKey))?.contextLength ?? null;
}

/** Models the server offers, from /api/tags. */
export async function ollamaModelIds(baseUrl: string, apiKey?: string): Promise<string[] | null> {
  const tags = await getJson<{ models?: { name?: string; model?: string }[] }>(`${trimSlashes(baseUrl)}/tags`, { apiKey });
  return tags ? (tags.models ?? []).map((m) => m.model ?? m.name ?? "").filter(Boolean) : null;
}

/** Whether Cortex sends the window itself: a local server keeps the model loaded at that size, cloud decides on its own. */
export const sendsNumCtx = (kind: ProviderKind | undefined) => kind === "ollama-local";
