import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decrypt } from "../../src/vault/crypto.ts";

// A private vault file, so the shared test vault stays untouched; the query string gives a fresh module instance.
const dir = await mkdtemp(join(tmpdir(), "cortex-vault-test-"));
const vaultPath = join(dir, "vault.json.enc");
const sharedVaultPath = process.env.CORTEX_VAULT_PATH;
process.env.CORTEX_VAULT_PATH = vaultPath;
// @ts-expect-error query-string import creates a separate module instance
const vault: typeof import("../../src/vault/vault.ts") = await import("../../src/vault/vault.ts?vault-test");
process.env.CORTEX_VAULT_PATH = sharedVaultPath;

afterAll(() => rm(dir, { recursive: true, force: true }));

test("concurrent writes all persist and the file decrypts", async () => {
  const keys = Array.from({ length: 12 }, (_, i) => `K${i}`);
  await Promise.all(keys.map((k) => vault.setVaultSecret(k, `value-${k}-${"x".repeat(40)}`)));
  await vault.deleteVaultSecret("K3");
  const stored = decrypt(await Bun.file(vaultPath).bytes().then(Buffer.from), process.env.CORTEX_VAULT_PASSWORD!);
  expect(Object.keys(stored).sort()).toEqual(keys.filter((k) => k !== "K3").sort());
});

test("a failed write leaves the cache without the unsaved secret", async () => {
  await rm(vaultPath, { force: true });
  await mkdir(vaultPath); // rename onto a directory fails
  await expect(vault.setVaultSecret("UNSAVED", "never-persisted-value")).rejects.toThrow();
  expect(await vault.getVaultSecret("UNSAVED")).toBeUndefined();
  expect(vault.vaultCacheSnapshot().UNSAVED).toBeUndefined();
  await rm(vaultPath, { recursive: true });
  await vault.setVaultSecret("AFTER", "still-works-afterwards");
  expect(await vault.getVaultSecret("AFTER")).toBe("still-works-afterwards");
});
