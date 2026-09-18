import { currentSkill } from "./context.ts";
import { getVaultSecret } from "../vault/vault.ts";
import { appendEvent } from "../db/events.ts";
import { currentSessionId } from "../run/context.ts";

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
//
// Throws if unset — use this only for a secret the skill can't function
// without. For a secret the skill should degrade gracefully without, declare
// it under REQUIRES.optionalSecrets and read it with getOptionalSecret().
export async function getSecret(key: string): Promise<string> {
  const skill = currentSkill();
  if (!skill.requiredSecrets.includes(key)) {
    if (skill.optionalSecrets.includes(key)) {
      throw new Error(
        `Skill "${skill.name}" declared "${key}" as optional — use getOptionalSecret(), not getSecret(), to read it.`
      );
    }
    throw new Error(
      `Skill "${skill.name}" did not declare "${key}" in its required secrets — denied.`
    );
  }
  assertNotReservedSecretKey(key);
  const value = await getVaultSecret(key);
  if (!value) throw new Error(`Secret "${key}" is not set in the vault.`);
  recordSecretUsed(key, skill.name);
  return value;
}

// Logging failure must never prevent a resolved secret from reaching the skill — that's this
// function's actual job. A call outside a run context (e.g. a unit test invoking skill code
// directly) has no session to attribute the event to; currentSessionId() throws there, which
// this treats the same as any other audit-logging failure: swallowed, not surfaced.
function recordSecretUsed(name: string, skill: string): void {
  try {
    appendEvent(currentSessionId(), { type: "secret.used", name, skill });
  } catch (err) {
    console.error(`Failed to record secret.used audit event for "${name}":`, err);
  }
}

// Never throws for an unset value — returns undefined instead, since an
// optional secret is one the skill is expected to work without. Still throws
// for a name that isn't declared in REQUIRES.secrets or REQUIRES.optionalSecrets.
export async function getOptionalSecret(key: string): Promise<string | undefined> {
  const skill = currentSkill();
  if (!skill.requiredSecrets.includes(key) && !skill.optionalSecrets.includes(key)) {
    throw new Error(
      `Skill "${skill.name}" did not declare "${key}" in its required or optional secrets — denied.`
    );
  }
  assertNotReservedSecretKey(key);
  const value = await getVaultSecret(key);
  // Only when actually defined — an optional secret that's simply unset shouldn't log a "used"
  // event for a resolution that returned nothing.
  if (value !== undefined) recordSecretUsed(key, skill.name);
  return value;
}
