// Shell secrets: given to a command that names them, which is recorded. Every command shares one user, so others can read them from it.
import { FieldError, type SecretSummary, type SecretUse } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Vault } from "./index.ts";

export class SecretRefused extends FieldError {}

export type Secrets = ReturnType<typeof createSecrets>;

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
// Names the box or the shell already set; a secret with one would be overwritten or break commands.
const RESERVED = new Set(["PATH", "HOME", "PWD", "SHELL", "USER", "TERM", "LANG", "HOSTNAME", "OLDPWD", "IFS", "PS1"]);

function validSecretName(name: string): string | null {
  if (!NAME.test(name)) return "Use letters, digits and underscores, starting with a letter or underscore (at most 64).";
  if (RESERVED.has(name) || /^(CORTEX|BOX)_/.test(name)) return `${name} is reserved.`;
  return null;
}

export function createSecrets(o: { store: Store; vault: Vault }) {
  const { store, vault } = o;
  return {
    list: (): SecretSummary[] => store.secretList(),

    set(name: string, value: string): string {
      const bad = validSecretName(name);
      if (bad) throw new SecretRefused(bad, "name");
      if (!value) throw new SecretRefused("The value is empty.", "value");
      return store.putSecret(name, vault.seal(value));
    },

    remove: (id: string) => store.deleteSecret(id),
    uses: (id: string): SecretUse[] => store.secretUses(id),

    /** Values for exactly these names, or a refusal naming the first that is missing. */
    forShell(names: string[]): { env: Record<string, string>; ids: string[] } {
      const env: Record<string, string> = {};
      const ids: string[] = [];
      for (const name of new Set(names)) {
        const s = store.secretByName(name);
        if (!s) throw new SecretRefused(`There is no secret named ${name}. Secrets are added in Settings.`);
        env[name] = vault.open(s.value);
        ids.push(s.id);
      }
      return { env, ids };
    },

    recordUse(ids: string[], use: { taskId: string; tool: string; callId: string }) {
      store.tx(() => {
        for (const id of ids) store.recordSecretUse({ secretId: id, ...use });
      });
    },
  };
}
