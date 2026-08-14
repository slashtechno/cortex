// Best-effort model discovery/capability detection. Two things this can
// learn that config/prefix-heuristics can't: what models a provider
// actually has right now (for the model picker), and — for providers that
// expose it — a model's real context window and vision support, straight
// from the provider instead of a guessed prefix list.
//
// Only Ollama's native API (distinct from its OpenAI-compat surface at
// [providers.<id>].base_url) exposes this; verified live against
// ollama.com: POST {base minus trailing /v1}/api/show returns
// `capabilities: string[]` (includes "vision" when applicable) and
// `model_info` with an architecture-prefixed "<arch>.context_length" key
// (e.g. "deepseek4.context_length", "gemma4.context_length" — the prefix
// varies per model family, so scan for the suffix rather than hardcoding
// one). Any other OpenAI-compatible provider (or Ollama being unreachable)
// degrades to "unknown" here, not an error — callers fall back to
// capabilities.ts's prefix heuristic and messages.ts skips trimming when
// the context window is unknown, rather than guessing.
import { loadConfig } from "../config/load.ts";
import { resolveApiKey } from "./resolveApiKey.ts";

export interface ModelCapabilities {
  vision: boolean | null; // null = undetected, not "false"
  contextLength: number | null;
}

export interface ModelListing {
  id: string;
}

// Caches both success AND failure per (providerId) / (providerId, modelId)
// — buildMessages() runs on every loop iteration, so an uncached failed
// probe would be a network round trip on every single turn forever.
const modelListCache = new Map<string, ModelListing[]>();
const capabilitiesCache = new Map<string, ModelCapabilities>();

function nativeApiBase(baseUrl: string): string {
  return baseUrl.replace(/\/v1\/?$/, "");
}

async function authHeaders(providerId: string): Promise<Record<string, string>> {
  const cfg = await loadConfig();
  const apiKey = await resolveApiKey(cfg.providers?.[providerId]?.api_key_secret);
  return { Authorization: `Bearer ${apiKey}` };
}

// OpenAI-compatible /v1/models — part of the standard surface every
// provider here already implements (it's how AI SDK's provider works at
// all), so this works for any provider, not just Ollama.
export async function listModels(providerId: string): Promise<ModelListing[]> {
  const cached = modelListCache.get(providerId);
  if (cached) return cached;

  const cfg = await loadConfig();
  const baseUrl = cfg.providers?.[providerId]?.base_url;
  if (!baseUrl) return [];

  try {
    const headers = await authHeaders(providerId);
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, { headers });
    if (!res.ok) throw new Error(`${res.status}`);
    const body = (await res.json()) as { data?: { id: string }[] };
    const models = (body.data ?? []).map((m) => ({ id: m.id }));
    modelListCache.set(providerId, models);
    return models;
  } catch {
    modelListCache.set(providerId, []); // cache the failure too
    return [];
  }
}

export async function getModelCapabilities(providerId: string, modelId: string): Promise<ModelCapabilities> {
  const cacheKey = `${providerId}:${modelId}`;
  const cached = capabilitiesCache.get(cacheKey);
  if (cached) return cached;

  const unknown: ModelCapabilities = { vision: null, contextLength: null };
  const cfg = await loadConfig();
  const baseUrl = cfg.providers?.[providerId]?.base_url;
  if (!baseUrl) {
    capabilitiesCache.set(cacheKey, unknown);
    return unknown;
  }

  try {
    const headers = await authHeaders(providerId);
    const res = await fetch(`${nativeApiBase(baseUrl)}/api/show`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ model: modelId }),
    });
    if (!res.ok) throw new Error(`${res.status}`);
    const body = (await res.json()) as { capabilities?: string[]; model_info?: Record<string, unknown> };

    const contextLengthKey = Object.keys(body.model_info ?? {}).find((k) => k.endsWith(".context_length"));
    const contextLength = contextLengthKey ? Number(body.model_info![contextLengthKey]) : null;

    const result: ModelCapabilities = {
      vision: body.capabilities ? body.capabilities.includes("vision") : null,
      contextLength: Number.isFinite(contextLength) ? contextLength : null,
    };
    capabilitiesCache.set(cacheKey, result);
    return result;
  } catch {
    capabilitiesCache.set(cacheKey, unknown);
    return unknown;
  }
}
