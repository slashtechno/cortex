import { currentSkill } from "./context.ts";
import { getVaultSecret } from "../vault/vault.ts";

// Vault key prefixes owned by other subsystems, not by the human pasting
// named secrets in via Settings → Vault. mcp/oauth.ts stores live OAuth
// state (access/refresh tokens, and for DCR servers a client_secret) under
// `mcp_oauth_state:<id>` and says outright that only the *key name* showing
// up on the Vault page is an accepted cosmetic leak — the value was never
// meant to be readable by anything else. Without this guard, a skill could
// declare REQUIRES.secrets: ["mcp_oauth_state:<id>"] and getSecret() below
// would hand it a live token blob same as any named secret, since it only
// checks "did the skill declare it" — a boundary a human skimming a REQUIRES
// list at review time could easily miss the significance of.
const RESERVED_SECRET_PREFIXES = ["mcp_oauth_state:"];

export function assertNotReservedSecretKey(key: string): void {
  const prefix = RESERVED_SECRET_PREFIXES.find((p) => key.startsWith(p));
  if (prefix) {
    throw new Error(
      `"${key}" is reserved for internal use (prefix "${prefix}") and cannot be declared as a skill secret.`
    );
  }
}

// Never a model-callable tool — this is an API available ONLY to already-
// approved skill code running inside app, imported directly by a skill's own
// .ts modules. Secret values must never re-enter model context or the events
// table; nothing in this file writes to either.
export async function getSecret(key: string): Promise<string> {
  const skill = currentSkill();
  if (!skill.requiredSecrets.includes(key)) {
    throw new Error(
      `Skill "${skill.name}" did not declare "${key}" in its required secrets — denied.`
    );
  }
  assertNotReservedSecretKey(key);
  const value = await getVaultSecret(key);
  if (!value) throw new Error(`Secret "${key}" is not set in the vault.`);
  return value;
}
