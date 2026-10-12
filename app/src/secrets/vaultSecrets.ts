// Shell secrets backed by the vault. A vault entry is app-only until its shell switch is turned on;
// a command then receives it only by naming it, and each use is recorded.
import type { SecretUse, VaultKeyInfo } from "@cortex/shared";
import { db } from "../db/client.ts";
import { getSession } from "../db/sessions.ts";
import { getVaultSecret, listVaultKeys } from "../vault/vault.ts";
import { SecretError, type Secrets } from "./types.ts";

// Vault keys owned by other subsystems (live OAuth state). They are not secrets a user manages or a command may ask for.
const INTERNAL_PREFIXES = ["mcp_oauth_state:"];
const isInternalKey = (key: string) => INTERNAL_PREFIXES.some((p) => key.startsWith(p));

export function assertUserKey(key: string): void {
  if (isInternalKey(key)) throw new Error(`"${key}" is reserved for internal use.`);
}

function shellEnabled(name: string): boolean {
  return db.query<{ shell: number }, [string]>("SELECT shell FROM secret_settings WHERE name = ?").get(name)?.shell === 1;
}

export function setShellEnabled(name: string, enabled: boolean): void {
  db.query("INSERT INTO secret_settings (name, shell) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET shell = excluded.shell").run(name, enabled ? 1 : 0);
}

// What the app keeps about a secret goes when the secret does.
export function forgetSecret(name: string): void {
  db.query("DELETE FROM secret_settings WHERE name = ?").run(name);
  db.query("DELETE FROM secret_uses WHERE name = ?").run(name);
}

export async function listVaultInfo(): Promise<VaultKeyInfo[]> {
  const keys = (await listVaultKeys()).filter((k) => !isInternalKey(k));
  return keys.sort().map((name) => ({
    name,
    shell: shellEnabled(name),
    lastUsedAt: db.query<{ at: string }, [string]>("SELECT MAX(used_at) AS at FROM secret_uses WHERE name = ?").get(name)?.at ?? null,
  }));
}

export function secretUsage(name: string, limit = 50): SecretUse[] {
  return db
    .query<{ session_id: string; tool: string; used_at: string }, [string, number]>(
      "SELECT session_id, tool, used_at FROM secret_uses WHERE name = ? ORDER BY id DESC LIMIT ?"
    )
    .all(name, limit)
    .map((r) => ({ sessionId: r.session_id, sessionTitle: getSession(r.session_id)?.title ?? null, tool: r.tool, usedAt: r.used_at }));
}

export const vaultSecrets: Secrets = {
  async resolveShell(names) {
    const out: Record<string, string> = {};
    for (const name of names) {
      if (isInternalKey(name)) throw new SecretError(`"${name}" is not available to commands.`);
      const value = await getVaultSecret(name);
      if (value === undefined) throw new SecretError(`Secret ${name} is not in the vault.`);
      if (!shellEnabled(name)) throw new SecretError(`Secret ${name} is switched off for commands. The user can turn it on in the Vault.`);
      out[name] = value;
    }
    return out;
  },
  recordUse({ name, sessionId, tool, callId }) {
    db.query("INSERT INTO secret_uses (name, session_id, tool, call_id, used_at) VALUES (?, ?, ?, ?, ?)").run(name, sessionId, tool, callId, new Date().toISOString());
  },
};
