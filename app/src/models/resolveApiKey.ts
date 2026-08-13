// Each provider (models/registry.ts) and the classifier (classifier/classify.ts)
// name their own vault secret via config.toml's api_key_secret — two
// providers' keys are never interchangeable, so there's no single shared
// credential here. Ollama Cloud isn't special-cased: it's just the provider
// that ships api_key_secret = "LLM_API_KEY" by default.
import { getVaultSecret } from "../vault/vault.ts";

// Falls back to a harmless placeholder if the named secret has no value yet
// (or no secret name was given at all) — most self-hosted/local servers
// (e.g. local Ollama) don't check auth, and AI SDK's OpenAI-compatible
// provider requires *some* non-empty string regardless.
export async function resolveApiKey(secretName: string | undefined): Promise<string> {
  if (!secretName) return "unused";
  const key = (await getVaultSecret(secretName)) ?? "";
  return key || "unused";
}
