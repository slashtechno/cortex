import { getVaultSecret } from "../vault/vault.ts";

// Falls back to a placeholder when no secret is set — most self-hosted/local servers don't
// check auth, and AI SDK's OpenAI-compatible provider requires some non-empty string regardless.
export const NO_KEY = "unused";

export async function resolveApiKey(secretName: string | undefined): Promise<string> {
  if (!secretName) return NO_KEY;
  const key = (await getVaultSecret(secretName)) ?? "";
  return key || NO_KEY;
}
