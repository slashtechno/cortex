// Generates CORTEX_VAULT_PASSWORD and EXEC_TOKEN when the environment leaves them unset and
// persists them to data/.secrets.json (0600), so the vault stays decryptable and the box keeps
// authenticating across restarts. An explicit env value always wins and is never written here.
import { dataPath } from "./paths.ts";
import { generateSecret } from "../auth/password.ts";
import { readIfExists, writeAtomic } from "../lib/atomicFile.ts";

const SECRETS_PATH = dataPath(".secrets.json");

const GENERATED_KEYS = ["CORTEX_VAULT_PASSWORD", "EXEC_TOKEN"] as const;
type GeneratedKey = (typeof GENERATED_KEYS)[number];
type StoredSecrets = Partial<Record<GeneratedKey, string>>;

async function loadStored(): Promise<StoredSecrets> {
  const text = await readIfExists(SECRETS_PATH, "utf-8");
  return text === null ? {} : JSON.parse(text);
}

async function saveStored(secrets: StoredSecrets): Promise<void> {
  await writeAtomic(SECRETS_PATH, JSON.stringify(secrets, null, 2), { mode: 0o600 });
}

// Call once at boot, before anything reads CORTEX_VAULT_PASSWORD or EXEC_TOKEN. Idempotent: a
// value removed from .env later falls back to the stored one instead of minting a new one, which
// would orphan the vault.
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
  // The box is a separate container and reads the token from this folder, the only part of data/ it sees.
  await writeAtomic(dataPath("box", "token"), process.env.EXEC_TOKEN!, { mode: 0o600 });
}
