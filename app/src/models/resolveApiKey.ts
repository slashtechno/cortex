// Ported from src/cortex/agent/models.py's _get_llm_api_key / is_ollama_cloud /
// _resolve_model_api_key. One vault secret (LLM_API_KEY) regardless of which
// OpenAI-compatible endpoint is configured — not a per-provider key store.
import { getVaultSecret } from "../vault/vault.ts";

// Hostname-exact match, not substring — "ollama.com" in base_url would also
// match an attacker-registered host like "ollama.com.evil.net". Used to gate
// whether the key is safe to send to ollama.com specifically.
export function isOllamaCloud(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase().replace(/\.$/, "");
    return host === "ollama.com" || host.endsWith(".ollama.com");
  } catch {
    return false;
  }
}

async function getVaultLlmApiKey(): Promise<string> {
  // Matches the current Python app's actual key name (confirmed against the
  // live vault: it stores this under LLM_API_KEY, not OLLAMA_TOKEN).
  return (await getVaultSecret("LLM_API_KEY")) ?? "";
}

// Falls back to a harmless placeholder if unset — most self-hosted/local
// servers (e.g. local Ollama) don't check auth at all, and AI SDK's
// OpenAI-compatible provider requires *some* non-empty string regardless.
export async function resolveApiKey(_baseUrl: string): Promise<string> {
  const key = await getVaultLlmApiKey();
  return key || "unused";
}
