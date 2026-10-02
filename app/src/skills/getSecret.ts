import { currentSkill } from "./context.ts";
import { getVaultSecret } from "../vault/vault.ts";
import { appendEvent } from "../db/events.ts";
import { currentSessionId } from "../run/context.ts";

// Vault key prefixes owned by other subsystems (live OAuth state, exec env vars). Without this guard
// a skill could declare one as a required secret and get it, since getSecret only checks the declaration.
const RESERVED_SECRET_PREFIXES = ["mcp_oauth_state:", "exec_env:"];

export function assertNotReservedSecretKey(key: string): void {
  const prefix = RESERVED_SECRET_PREFIXES.find((p) => key.startsWith(p));
  if (prefix) {
    throw new Error(
      `"${key}" is reserved for internal use (prefix "${prefix}") and cannot be declared as a skill secret.`
    );
  }
}

// Never a model-callable tool: only approved skill code reaches it. Values must not enter model
// context or the events table. Throws if unset; use getOptionalSecret() for optional secrets.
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

// An audit-log failure must not block the secret. Outside a run (a unit test) there is no session
// to attribute the event to and currentSessionId() throws, which is swallowed the same way.
function recordSecretUsed(name: string, skill: string): void {
  try {
    appendEvent(currentSessionId(), { type: "secret.used", name, skill });
  } catch (err) {
    console.error(`Failed to record secret.used audit event for "${name}":`, err);
  }
}

// Returns undefined for an unset value. Still throws for a name not declared in REQUIRES.
export async function getOptionalSecret(key: string): Promise<string | undefined> {
  const skill = currentSkill();
  if (!skill.requiredSecrets.includes(key) && !skill.optionalSecrets.includes(key)) {
    throw new Error(
      `Skill "${skill.name}" did not declare "${key}" in its required or optional secrets — denied.`
    );
  }
  assertNotReservedSecretKey(key);
  const value = await getVaultSecret(key);
  // An unset optional secret logs no "used" event.
  if (value !== undefined) recordSecretUsed(key, skill.name);
  return value;
}
