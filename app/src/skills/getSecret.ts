import { currentSkill } from "./context.ts";
import { getVaultSecret } from "../vault/vault.ts";

// Vault key prefixes owned by other subsystems (e.g. mcp/oauth.ts's live OAuth
// state), not by named secrets a human pastes in via Settings → Vault. Without
// this guard, a skill could declare one as a required secret and getSecret()
// would hand it a live token blob, since it only checks "did the skill declare it".
const RESERVED_SECRET_PREFIXES = ["mcp_oauth_state:", "exec_env:"];

export function assertNotReservedSecretKey(key: string): void {
  const prefix = RESERVED_SECRET_PREFIXES.find((p) => key.startsWith(p));
  if (prefix) {
    throw new Error(
      `"${key}" is reserved for internal use (prefix "${prefix}") and cannot be declared as a skill secret.`
    );
  }
}

// Never a model-callable tool — available only to already-approved skill code,
// imported directly by a skill's own modules. Values must never re-enter model
// context or the events table; nothing in this file writes to either.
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
