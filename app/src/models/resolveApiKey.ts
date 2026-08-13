// Ported from src/cortex/agent/models.py's _get_llm_api_key /
// _resolve_model_api_key. One vault secret (LLM_API_KEY) regardless of which
// OpenAI-compatible provider/endpoint is configured — not a per-provider key
// store, and Ollama Cloud isn't special-cased: it's just the default entry
// in the provider list (see models/registry.ts).
import { getVaultSecret } from "../vault/vault.ts";

// Falls back to a harmless placeholder if unset — most self-hosted/local
// servers (e.g. local Ollama) don't check auth at all, and AI SDK's
// OpenAI-compatible provider requires *some* non-empty string regardless.
export async function resolveApiKey(_baseUrl: string): Promise<string> {
  const key = (await getVaultSecret("LLM_API_KEY")) ?? "";
  return key || "unused";
}
