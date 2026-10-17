// Bun preload, run once per file. Every file must share the same env: modules read it at import time, and whichever
// file loads one first pins its value for the rest of the process. The wipe and seed below run once per process
// (sentinel in process.env). The data directory is wiped first, so the config override holds only the seed below and every machine behaves alike.
// Inside the repo, two levels under the root, so test skills can import app/src by their usual relative path.
export const CORTEX_DATA_DIR = new URL("../../.test-data", import.meta.url).pathname;
export const CORTEX_VAULT_PASSWORD = "test-shared-vault-password";
export const CORTEX_PASSWORD_OVERRIDE = "testpass123";
export const CORTEX_PUBLIC_URL = "http://cortex.test";

process.env.CORTEX_DATA_DIR = CORTEX_DATA_DIR;
process.env.CORTEX_VAULT_PASSWORD = CORTEX_VAULT_PASSWORD;
process.env.CORTEX_PASSWORD_OVERRIDE = CORTEX_PASSWORD_OVERRIDE;
process.env.CORTEX_PUBLIC_URL = CORTEX_PUBLIC_URL;
process.env.CORTEX_SKIP_BOX_SETUP = "1";
process.env.CORTEX_TRUST_PROXY = "1"; // every login-performing test spoofs its own X-Forwarded-For

if (!process.env.CORTEX_TEST_INITIALIZED) {
  process.env.CORTEX_TEST_INITIALIZED = "1";
  const { rm } = await import("node:fs/promises");
  await rm(CORTEX_DATA_DIR, { recursive: true, force: true });

  // No provider ships, so every test process starts with the one most tests expect, as a user would have after "Add Ollama Cloud".
  await Bun.write(
    `${CORTEX_DATA_DIR}/config.toml`,
    `[model]\nprovider = "ollama-cloud"\nname = "deepseek-v4.1-flash"\n\n[providers.ollama-cloud]\nlabel = "Ollama Cloud"\nkind = "ollama-cloud"\nbase_url = "https://ollama.com/api"\napi_key_secret = "LLM_API_KEY"\n`
  );

  // Migrations run on import of db/client.ts, so it must come after the cleanup above.
  await import("../src/db/client.ts");

  // LLM_API_KEY is copied read-only from the real vault so live tests work; without it only those tests fail.
  const { encrypt, decrypt } = await import("../src/vault/crypto.ts");
  const { readFile } = await import("node:fs/promises");
  const testSecrets: Record<string, string> = {};
  try {
    const dotenv = await readFile(".env", "utf-8").catch(() => "");
    const realPassword = dotenv.match(/^CORTEX_VAULT_PASSWORD=(.*)$/m)?.[1]?.trim();
    if (!realPassword) throw new Error("CORTEX_VAULT_PASSWORD not found in repo-root .env");
    const realBlob = await readFile("data/vault.json.enc");
    const realSecrets = decrypt(realBlob, realPassword);
    if (realSecrets.LLM_API_KEY) testSecrets.LLM_API_KEY = realSecrets.LLM_API_KEY;
  } catch (err) {
    console.warn(
      `[test setup] could not seed LLM_API_KEY from the real vault (${(err as Error).message}) — ` +
        "live model-call tests will fail until data/vault.json.enc decrypts with .env's CORTEX_VAULT_PASSWORD."
    );
  }
  await Bun.write(`${CORTEX_DATA_DIR}/vault.json.enc`, encrypt(testSecrets, CORTEX_VAULT_PASSWORD));
}
