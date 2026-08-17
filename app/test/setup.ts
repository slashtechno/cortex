// Preload (bunfig.toml [test].preload) — runs before every test file, since
// `--isolate` gives each file a fresh module registry but re-executes this
// script too (it does NOT run once globally). That's fine for the env
// assignments below (every file sets the same values, so who "wins" doesn't
// matter) but the DESTRUCTIVE one-time setup (wipe stale state, migrate,
// seed the test vault) must only happen once — guarded by a process.env
// sentinel, since test files run sequentially within one `bun test`
// invocation.
//
// Why shared, not per-file: modules that read process.env at their own
// top level (db/client.ts, vault/vault.ts, skills/approve.ts, ...) get
// reached transitively through `../src/index.ts` — whichever test file's
// import graph touches one of those modules FIRST pins its env-derived
// config for every later file that imports the same module, even under
// `--isolate`. The only reliable fix is for every file to agree on the same
// values, not to isolate per file.
export const CORTEX_DB_PATH = "/tmp/cortex-test-shared.db";
export const CORTEX_AUTH_PATH = "/tmp/cortex-test-shared-auth.json";
export const CORTEX_VAULT_PATH = "/tmp/cortex-test-shared-vault.enc";
export const CORTEX_VAULT_PASSWORD = "test-shared-vault-password";
export const CORTEX_PASSWORD_OVERRIDE = "testpass123";
// Fake but well-formed — only used to build MCP OAuth redirect_uris (see
// mcp/oauth.ts's requirePublicOrigin) in tests that never actually redirect
// a browser anywhere.
export const CORTEX_PUBLIC_URL = "http://cortex.test";
// config/load.ts merges repo-root config.toml (shipped default, host-reachable — its
// [classifier].provider is "ollama-cloud") with data/config.toml (gitignored, a developer's own
// runtime override — e.g. pointed at a local Ollama reachable only from inside Docker via
// host.docker.internal). Left unset, tests would silently pick up whatever a given machine's
// data/config.toml happens to say and fail closed (flagged: true) the moment that override isn't
// reachable from the bare host `bun test` runs on. Pointed at a path that never exists, so the
// override layer is always empty and every machine tests the same shipped defaults — the same
// isolation already applied to CORTEX_DB_PATH etc. above, just missing for config until now.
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

// A file-based marker would persist across separate `bun test` invocations
// (stale /tmp state from a prior run), skipping the wipe and quietly
// accumulating junk across runs. process.env is scoped to this one process
// — exactly "once per `bun test` invocation," which is what's needed.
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

  // Migrations run as a module-load side effect (see db/client.ts) — this
  // dynamic import is what times that to run AFTER the rm() cleanup above,
  // same as it did when this called an explicit migrate() function.
  await import("../src/db/client.ts");

  // Seed the test vault with a real LLM_API_KEY (read from the real vault,
  // read-only) so live model-call tests work, without ever pointing any
  // test at the real vault file itself. If the real vault can't be read —
  // e.g. its password no longer matches .env — degrade to an empty test
  // vault rather than crashing the whole suite: only the tests that need a
  // live model call will fail, and with a clear reason why.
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
