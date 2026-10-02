// Exec env vars are forwarded into every workspace_exec/spawn_process shell, so any command the
// agent runs can read them and a command that prints them lands in the session log. Use them only
// for low-value credentials.
//
// Stored in the encrypted vault under a reserved key prefix, which getSecret() refuses to read.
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

// Every exec env var, for forwarding into an exec RPC call.
export async function resolveExecEnv(): Promise<Record<string, string>> {
  const names = await listExecEnvVars();
  const out: Record<string, string> = {};
  for (const name of names) {
    const value = await getVaultSecret(PREFIX + name);
    if (value !== undefined) out[name] = value;
  }
  return out;
}
