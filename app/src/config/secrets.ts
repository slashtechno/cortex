// Makes `.env` optional for CORTEX_VAULT_PASSWORD/EXEC_TOKEN: when either is unset in the
// environment, generate it and persist it to data/.secrets.json (0600) so the vault stays
// decryptable and sandboxes keep authenticating across restarts — same "generate once on first
// boot, reuse forever" shape as auth/password.ts's initAuth() for the login password. An explicit
// env value (from .env or otherwise) always wins and is never written here, mirroring
// CORTEX_PASSWORD_OVERRIDE's relationship to the generated login password.
import { readFile, writeFile, rename, chmod, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { dataPath } from "./paths.ts";
import { generateSecret } from "../auth/password.ts";

const SECRETS_PATH = dataPath("CORTEX_SECRETS_PATH", ".secrets.json");

const GENERATED_KEYS = ["CORTEX_VAULT_PASSWORD", "EXEC_TOKEN"] as const;
type GeneratedKey = (typeof GENERATED_KEYS)[number];
type StoredSecrets = Partial<Record<GeneratedKey, string>>;

async function loadStored(): Promise<StoredSecrets> {
  try {
    return JSON.parse(await readFile(SECRETS_PATH, "utf-8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
}

// Atomic (temp + rename) + 0600, same as vault.ts's own writes — a crash mid-write must never
// leave a truncated/partial secrets file behind.
async function saveStored(secrets: StoredSecrets): Promise<void> {
  await mkdir(dirname(SECRETS_PATH), { recursive: true });
  const tmp = `${SECRETS_PATH}.tmp`;
  await writeFile(tmp, JSON.stringify(secrets, null, 2));
  await chmod(tmp, 0o600);
  await rename(tmp, SECRETS_PATH);
}

// Call once at boot, before anything reads CORTEX_VAULT_PASSWORD (vault/vault.ts) or EXEC_TOKEN
// (sandbox/manager.ts, execRpc/client.ts). Idempotent and safe on every boot: an already-set env
// var is left untouched and never persisted, so removing it from .env later falls back to whatever
// was already generated rather than minting a fresh one (which would orphan the vault).
export async function ensureGeneratedSecrets(): Promise<void> {
  const stored = await loadStored();
  let dirty = false;

  for (const key of GENERATED_KEYS) {
    if (process.env[key]) continue; // explicit env wins — nothing to generate or persist
    if (!stored[key]) {
      stored[key] = generateSecret(32);
      dirty = true;
    }
    process.env[key] = stored[key];
  }

  if (dirty) await saveStored(stored);
}
