import { readFile, writeFile, rename, chmod, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { encrypt, decrypt } from "./crypto.ts";

const VAULT_PATH = process.env.CORTEX_VAULT_PATH ?? "data/vault.json.enc";

// Decrypted only in this process's memory, never written to disk decrypted,
// never logged to the events table. Loaded lazily and cached — re-read via
// reload() after an external write (e.g. the settings UI adding a secret).
let cache: Record<string, string> | null = null;

function password(): string {
  const pw = process.env.CORTEX_VAULT_PASSWORD;
  if (!pw) throw new Error("CORTEX_VAULT_PASSWORD not set");
  return pw;
}

async function load(): Promise<Record<string, string>> {
  if (cache) return cache;
  try {
    const blob = await readFile(VAULT_PATH);
    cache = decrypt(blob, password());
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      cache = {};
    } else {
      throw err;
    }
  }
  return cache;
}

export async function getVaultSecret(key: string): Promise<string | undefined> {
  const secrets = await load();
  return secrets[key];
}

// Key NAMES only — never used to return a secret's value over the wire.
export async function listVaultKeys(): Promise<string[]> {
  return Object.keys(await load());
}

export async function setVaultSecret(key: string, value: string): Promise<void> {
  const secrets = await load();
  secrets[key] = value;
  // Atomic (temp + rename), same pattern as auth/store.ts's saveAuth — a
  // direct writeFile() truncates the existing blob in place, so a crash or
  // OOM mid-write leaves a file whose GCM tag can never validate again and
  // every secret in it is unrecoverable, with no on-disk backup.
  await mkdir(dirname(VAULT_PATH), { recursive: true });
  const tmp = `${VAULT_PATH}.tmp`;
  await writeFile(tmp, encrypt(secrets, password()));
  await chmod(tmp, 0o600);
  await rename(tmp, VAULT_PATH);
  cache = secrets;
}

// Returns false without writing if the key didn't exist — callers use that
// to 404 instead of a silent no-op success.
export async function deleteVaultSecret(key: string): Promise<boolean> {
  const secrets = await load();
  if (!(key in secrets)) return false;
  const { [key]: _removed, ...rest } = secrets;

  await mkdir(dirname(VAULT_PATH), { recursive: true });
  const tmp = `${VAULT_PATH}.tmp`;
  await writeFile(tmp, encrypt(rest, password()));
  await chmod(tmp, 0o600);
  await rename(tmp, VAULT_PATH);
  cache = rest;
  return true;
}

export function reloadVault(): void {
  cache = null;
}
