import { readFile, writeFile, rename, chmod, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { encrypt, decrypt } from "./crypto.ts";
import { dataPath } from "../config/paths.ts";

const VAULT_PATH = dataPath("CORTEX_VAULT_PATH", "vault.json.enc");

// Decrypted only in this process's memory, never written to disk decrypted,
// never logged to the events table. Loaded lazily and cached; setVaultSecret/
// deleteVaultSecret update this cache directly, so within one process it never
// goes stale after an in-process write. There is currently no code path that
// writes vault.json.enc from outside this process, so there is nothing to
// invalidate this cache for — a prior reloadVault() export existed for that
// case but had zero callers and was removed (see the maintainability audit
// that also fixed the destroySandbox/orphaned-events issues). If an external
// writer is ever added, that writer needs a real invalidation call here.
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

// Synchronous snapshot for db/events.ts's scrubSecrets call — appendEvent() must stay synchronous
// (see its own docstring), so it can't await load(). Empty until warmVaultCache() has run once;
// callers that need a guaranteed-warm cache (boot) use that, not this.
export function vaultCacheSnapshot(): Record<string, string> {
  return cache ?? {};
}

// Call once at boot, before anything can append a durable event, so vaultCacheSnapshot() is never
// empty during a real run — an unwarmed cache would make scrubbing silently a no-op.
export async function warmVaultCache(): Promise<void> {
  await load();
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
  // Atomic (temp + rename) — a direct writeFile() truncates in place, so a crash mid-write
  // leaves a file whose GCM tag can never validate again, with every secret unrecoverable.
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

