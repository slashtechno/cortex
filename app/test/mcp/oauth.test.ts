import { afterAll, expect, test } from "bun:test";
import { CortexOAuthClientProvider } from "../../src/mcp/oauth.ts";
import { deleteVaultSecret, getVaultSecret } from "../../src/vault/vault.ts";

const ID = "oauth_race_test";
afterAll(async () => {
  await deleteVaultSecret(`mcp_oauth_state:${ID}`);
});

test("concurrent provider saves keep every field", async () => {
  const provider = new CortexOAuthClientProvider(ID, true);
  await Promise.all([
    provider.saveClientInformation({ client_id: "c1", redirect_uris: [] } as never),
    provider.saveTokens({ access_token: "tok", token_type: "bearer" }),
    provider.saveCodeVerifier("verifier"),
  ]);
  const stored = JSON.parse((await getVaultSecret(`mcp_oauth_state:${ID}`))!);
  expect(stored.clientInformation.client_id).toBe("c1");
  expect(stored.tokens.access_token).toBe("tok");
  expect(stored.pendingCodeVerifier).toBe("verifier");
});

test("a failed write does not block later updates", async () => {
  const provider = new CortexOAuthClientProvider(ID, true);
  await provider.invalidateCredentials("verifier");
  await provider.saveCodeVerifier("second");
  expect(await provider.codeVerifier()).toBe("second");
});
