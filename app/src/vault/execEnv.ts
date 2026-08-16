// Exec env vars: unlike Vault secrets, these ARE forwarded into workspace_exec/spawn_process's
// shell env on every call (app/src/tools/workspace.ts, processes.ts) — readable by any command
// the agent runs there, and by extension recorded in the session log the moment a command
// prints them (e.g. `env`). Use only for low-value credentials (see docker-compose.yml,
// Dockerfile.exec, ARCHITECTURE.md's "Containers" section for the trade this accepts).
//
// Stored in the same encrypted Vault file as ordinary secrets (same at-rest protection), under
// a reserved key prefix — see getSecret.ts's RESERVED_SECRET_PREFIXES, which blocks this prefix
// from ever being read back through the app-only getSecret() path.
import { getVaultSecret, setVaultSecret, deleteVaultSecret, listVaultKeys } from "./vault.ts";

const PREFIX = "exec_env:";

export async function listExecEnvVars(): Promise<string[]> {
  const keys = await listVaultKeys();
  return keys.filter((k) => k.startsWith(PREFIX)).map((k) => k.slice(PREFIX.length));
}

export async function setExecEnvVar(name: string, value: string): Promise<void> {
  await setVaultSecret(PREFIX + name, value);
}

export async function deleteExecEnvVar(name: string): Promise<boolean> {
  return deleteVaultSecret(PREFIX + name);
}

// Every exec env var, resolved for forwarding into an exec RPC call — global, not per-tool
// selective, since nothing yet needs a declaration mechanism to pick a subset.
export async function resolveExecEnv(): Promise<Record<string, string>> {
  const names = await listExecEnvVars();
  const out: Record<string, string> = {};
  for (const name of names) {
    const value = await getVaultSecret(PREFIX + name);
    if (value !== undefined) out[name] = value;
  }
  return out;
}
