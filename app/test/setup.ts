// Bun preload, run once per file. Every file must share the same env: modules read it at import time, and whichever
// file loads one first pins its value for the rest of the process. The wipe and seed below run once per process
// (sentinel in process.env). Config overrides point at a path that never exists so every machine uses the shipped defaults.
export const CORTEX_DB_PATH = "/tmp/cortex-test-shared.db";
export const CORTEX_AUTH_PATH = "/tmp/cortex-test-shared-auth.json";
export const CORTEX_VAULT_PATH = "/tmp/cortex-test-shared-vault.enc";
export const CORTEX_VAULT_PASSWORD = "test-shared-vault-password";
export const CORTEX_PASSWORD_OVERRIDE = "testpass123";
export const CORTEX_PUBLIC_URL = "http://cortex.test";
export const CORTEX_CONFIG_OVERRIDE_PATH = "/tmp/cortex-test-shared-config-override.toml";

process.env.CORTEX_DB_PATH = CORTEX_DB_PATH;
process.env.CORTEX_AUTH_PATH = CORTEX_AUTH_PATH;
process.env.CORTEX_VAULT_PATH = CORTEX_VAULT_PATH;
process.env.CORTEX_VAULT_PASSWORD = CORTEX_VAULT_PASSWORD;
process.env.CORTEX_PASSWORD_OVERRIDE = CORTEX_PASSWORD_OVERRIDE;
process.env.CORTEX_PUBLIC_URL = CORTEX_PUBLIC_URL;
process.env.CORTEX_CONFIG_OVERRIDE_PATH = CORTEX_CONFIG_OVERRIDE_PATH;
process.env.CORTEX_TRUST_PROXY = "1"; // every login-performing test spoofs its own X-Forwarded-For
process.env.CORTEX_SKILLS_PROPOSED_DIR = "data/.test-skills-proposed";
process.env.CORTEX_SKILLS_ACTIVE_DIR = "data/.test-skills-active";
process.env.CORTEX_WORKSPACE_PATH = "/tmp/cortex-test-shared-workspace";
process.env.CORTEX_SESSION_DATA_PATH = "/tmp/cortex-test-shared-session-data";

if (!process.env.CORTEX_TEST_INITIALIZED) {
  process.env.CORTEX_TEST_INITIALIZED = "1";
  const { rm } = await import("node:fs/promises");
  await Promise.all([
    rm(CORTEX_DB_PATH, { force: true }),
    rm(`${CORTEX_DB_PATH}-wal`, { force: true }),
    rm(`${CORTEX_DB_PATH}-shm`, { force: true }),
    rm(CORTEX_AUTH_PATH, { force: true }),
    rm(CORTEX_VAULT_PATH, { force: true }),
    rm(process.env.CORTEX_SKILLS_PROPOSED_DIR!, { recursive: true, force: true }),
    rm(process.env.CORTEX_SKILLS_ACTIVE_DIR!, { recursive: true, force: true }),
    rm(process.env.CORTEX_WORKSPACE_PATH!, { recursive: true, force: true }),
    rm(process.env.CORTEX_SESSION_DATA_PATH!, { recursive: true, force: true }),
  ]);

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
  await Bun.write(CORTEX_VAULT_PATH, encrypt(testSecrets, CORTEX_VAULT_PASSWORD));
}
