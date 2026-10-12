import { expect, test } from "bun:test";
import { makeSession } from "../helpers/fixtures.ts";

const { setVaultSecret } = await import("../../src/vault/vault.ts");
const { vaultSecrets, setShellEnabled, listVaultInfo, secretUsage, assertUserKey, forgetSecret } = await import("../../src/secrets/vaultSecrets.ts");
const { SecretError } = await import("../../src/secrets/types.ts");

test("a vault entry is not available to commands until its switch is on", async () => {
  await setVaultSecret("TEST_TOKEN_A", "value-a");
  const err = await vaultSecrets.resolveShell(["TEST_TOKEN_A"]).catch((e) => e);
  expect(err).toBeInstanceOf(SecretError);
  expect(err.message).toContain("switched off");
  setShellEnabled("TEST_TOKEN_A", true);
  expect(await vaultSecrets.resolveShell(["TEST_TOKEN_A"])).toEqual({ TEST_TOKEN_A: "value-a" });
});

test("only the named secrets are returned", async () => {
  await setVaultSecret("TEST_TOKEN_B", "b");
  await setVaultSecret("TEST_TOKEN_C", "c");
  setShellEnabled("TEST_TOKEN_B", true);
  setShellEnabled("TEST_TOKEN_C", true);
  expect(Object.keys(await vaultSecrets.resolveShell(["TEST_TOKEN_B"]))).toEqual(["TEST_TOKEN_B"]);
});

test("an unknown name is an error, not an empty value", async () => {
  expect(await vaultSecrets.resolveShell(["NOPE_NOT_THERE"]).catch((e) => e)).toBeInstanceOf(SecretError);
});

test("each use is recorded and shows in the key's list", async () => {
  await setVaultSecret("TEST_TOKEN_D", "d");
  const session = makeSession({ title: "uses it" });
  vaultSecrets.recordUse({ name: "TEST_TOKEN_D", sessionId: session.id, tool: "bash", callId: "c1" });
  const info = (await listVaultInfo()).find((k) => k.name === "TEST_TOKEN_D")!;
  expect(info.shell).toBe(false);
  expect(info.lastUsedAt).not.toBeNull();
  expect(secretUsage("TEST_TOKEN_D")[0]).toMatchObject({ sessionId: session.id, sessionTitle: "uses it", tool: "bash" });
});

test("internal vault keys cannot be created or asked for", async () => {
  expect(() => assertUserKey("mcp_oauth_state:github")).toThrow();
  expect(await vaultSecrets.resolveShell(["mcp_oauth_state:github"]).catch((e) => e)).toBeInstanceOf(SecretError);
});

test("a secret's uses go when the secret is deleted", () => {
  forgetSecret("TEST_TOKEN_D");
  const s = makeSession({});
  vaultSecrets.recordUse({ name: "TEST_TOKEN_D", sessionId: s.id, tool: "bash", callId: "c1" });
  expect(secretUsage("TEST_TOKEN_D")).toHaveLength(1);
  forgetSecret("TEST_TOKEN_D");
  expect(secretUsage("TEST_TOKEN_D")).toHaveLength(0);
});
