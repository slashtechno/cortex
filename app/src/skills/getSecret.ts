import { currentSkill } from "./context.ts";
import { getVaultSecret } from "../vault/vault.ts";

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
  const value = await getVaultSecret(key);
  if (!value) throw new Error(`Secret "${key}" is not set in the vault.`);
  return value;
}
