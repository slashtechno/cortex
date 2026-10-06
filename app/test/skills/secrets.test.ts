// getSecret: one declared list, throws on an unset secret unless `optional` is passed, and approval rejects the removed optionalSecrets list.
import { expect, test } from "bun:test";

const { getSecret } = await import("../../src/skills/getSecret.ts");
const { skillContext } = await import("../../src/skills/context.ts");
const { setVaultSecret, deleteVaultSecret } = await import("../../src/vault/vault.ts");
const { proposeSkill } = await import("../../src/skills/propose.ts");
const { approveSkill } = await import("../../src/skills/approve.ts");

const inSkill = <T>(secrets: string[], fn: () => Promise<T>) => skillContext.run({ name: "secret-test-skill", secrets }, fn);

test("a declared, set secret is returned", async () => {
  await setVaultSecret("SECRETS_TEST_SET", "the-value");
  try {
    expect(await inSkill(["SECRETS_TEST_SET"], () => getSecret("SECRETS_TEST_SET"))).toBe("the-value");
  } finally {
    await deleteVaultSecret("SECRETS_TEST_SET");
  }
});

test("an unset secret throws, or returns undefined when optional", async () => {
  await deleteVaultSecret("SECRETS_TEST_UNSET");
  await expect(inSkill(["SECRETS_TEST_UNSET"], () => getSecret("SECRETS_TEST_UNSET"))).rejects.toThrow("is not set in the vault");
  expect(await inSkill(["SECRETS_TEST_UNSET"], () => getSecret("SECRETS_TEST_UNSET", { optional: true }))).toBeUndefined();
});

test("an undeclared name is denied even when optional, and even if it exists in the vault", async () => {
  await setVaultSecret("SECRETS_TEST_OTHER", "exists");
  try {
    await expect(inSkill(["SOMETHING_ELSE"], () => getSecret("SECRETS_TEST_OTHER", { optional: true }))).rejects.toThrow("did not declare");
  } finally {
    await deleteVaultSecret("SECRETS_TEST_OTHER");
  }
});

test("a reserved internal key prefix is denied", async () => {
  await expect(inSkill(["exec_env:LEAK"], () => getSecret("exec_env:LEAK", { optional: true }))).rejects.toThrow("reserved");
});

test("approval rejects a skill that still declares REQUIRES.optionalSecrets, and says what to do", async () => {
  await proposeSkill("secrets-old-style", {
    "index.ts": `export const REQUIRES = { optionalSecrets: ["X"] };\nexport const TOOLS = [];`,
  });
  await expect(approveSkill("secrets-old-style")).rejects.toThrow("getSecret(key, { optional: true })");
});
