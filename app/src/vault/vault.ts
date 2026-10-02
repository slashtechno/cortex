import { encrypt, decrypt } from "./crypto.ts";
import { dataPath } from "../config/paths.ts";
import { readIfExists, writeAtomic } from "../lib/atomicFile.ts";

const VAULT_PATH = dataPath("CORTEX_VAULT_PATH", "vault.json.enc");

// Decrypted only in this process's memory. Loaded lazily; `persist` replaces it after each
// successful write. Nothing outside this process writes the file, so there is no other
// invalidation.
let cache: Record<string, string> | null = null;

function password(): string {
  const pw = process.env.CORTEX_VAULT_PASSWORD;
  if (!pw) throw new Error("CORTEX_VAULT_PASSWORD not set");
  return pw;
}

async function load(): Promise<Record<string, string>> {
  if (cache) return cache;
  const blob = await readIfExists(VAULT_PATH);
  cache = blob === null ? {} : decrypt(blob, password());
  return cache;
}

// Synchronous snapshot for scrubSecrets, because appendEvent() cannot await. Empty until
// warmVaultCache() has run.
export function vaultCacheSnapshot(): Record<string, string> {
  return cache ?? {};
}

// Call once at boot, before any durable event is appended; an unwarmed cache makes scrubbing a no-op.
export async function warmVaultCache(): Promise<void> {
  await load();
}

export async function getVaultSecret(key: string): Promise<string | undefined> {
  const secrets = await load();
  return secrets[key];
}

// Key names only; values never leave through this call.
export async function listVaultKeys(): Promise<string[]> {
  return Object.keys(await load());
}

// Writes are serialized and each starts from the latest persisted state. `.then(run, run)` keeps
// the queue alive after a failed write. Returns false when `change` returns null (nothing to write).
let writeQueue: Promise<unknown> = Promise.resolve();

function persistChange(change: (current: Record<string, string>) => Record<string, string> | null): Promise<boolean> {
  const run = async (): Promise<boolean> => {
    const next = change(await load());
    if (!next) return false;
    await writeAtomic(VAULT_PATH, encrypt(next, password()), { mode: 0o600 });
    cache = next;
    return true;
  };
  const result = writeQueue.then(run, run);
  writeQueue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

export async function setVaultSecret(key: string, value: string): Promise<void> {
  await persistChange((current) => ({ ...current, [key]: value }));
}

// Returns false without writing if the key did not exist, so callers can 404.
export function deleteVaultSecret(key: string): Promise<boolean> {
  return persistChange((current) => {
    if (!(key in current)) return null;
    const { [key]: _removed, ...rest } = current;
    return rest;
  });
}
