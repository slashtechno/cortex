// CortexOAuthClientProvider driven through the SDK's auth() against a local fake authorization
// server and a real MCP transport. No cortex route is involved, so the loopback URL guard does not apply.
import { afterAll, expect, test } from "bun:test";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { startFakeAuthServer, startFakeMcpServer } from "../helpers/fakeServers.ts";

const { setVaultSecret, deleteVaultSecret } = await import("../../src/vault/vault.ts");
const { CortexOAuthClientProvider } = await import("../../src/mcp/oauth.ts");

const STATE_KEYS = ["fake_as_server", "fake_as_server_2", "wiring_test"].map((id) => `mcp_oauth_state:${id}`);
afterAll(() => Promise.all(STATE_KEYS.map((k) => deleteVaultSecret(k))));

test("full OAuth flow: discovery, DCR, PKCE authorize URL, code exchange, and refresh", async () => {
  const as = startFakeAuthServer();
  try {
    const provider = new CortexOAuthClientProvider("fake_as_server", true);

    expect(await auth(provider, { serverUrl: as.origin })).toBe("REDIRECT");
    expect(as.seen.registeredClientId).toBe("dcr-client-1");
    const authUrl = new URL(provider.lastAuthorizationUrl!);
    expect(authUrl.origin).toBe(as.origin);
    expect(authUrl.pathname).toBe("/authorize");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authUrl.searchParams.get("code_challenge")).toBeTruthy();
    expect(authUrl.searchParams.get("client_id")).toBe("dcr-client-1");
    expect(authUrl.searchParams.get("redirect_uri")).toBe(provider.redirectUrl);
    expect(authUrl.searchParams.get("state")).toBeTruthy();

    // The fake server needs code and code_verifier, so success proves the provider persisted the PKCE verifier.
    expect(await auth(provider, { serverUrl: as.origin, authorizationCode: "fabricated-code" })).toBe("AUTHORIZED");
    const exchanged = await provider.tokens();
    expect(exchanged?.access_token).toBe("at-1");
    expect(exchanged?.refresh_token).toBe("rt-1");

    // With a saved refresh token and no code, auth() refreshes instead of starting a new flow.
    expect(await auth(provider, { serverUrl: as.origin })).toBe("AUTHORIZED");
    expect(as.seen.tokenRequests).toBe(2);
    expect((await provider.tokens())?.access_token).toBe("at-2");
  } finally {
    as.stop();
  }
}, 15_000);

test("connectMcpServer with an OAuth authProvider sends the stored access token to a real MCP server", async () => {
  const token = "correct-access-token";
  const mcp = await startFakeMcpServer(token);
  await setVaultSecret("mcp_oauth_state:wiring_test", JSON.stringify({ tokens: { access_token: token, token_type: "bearer" } }));
  try {
    const { connectMcpServer, listMcpTools } = await import("../../src/mcp/client.ts");
    const client = await connectMcpServer({ url: mcp.url, authProvider: new CortexOAuthClientProvider("wiring_test", false) });
    expect((await listMcpTools(client)).map((t) => t.name)).toContain("ping");
  } finally {
    mcp.stop();
  }
}, 15_000);

test("non-interactive provider refuses to start a new authorization flow (no tokens, no refresh_token)", async () => {
  const as = startFakeAuthServer();
  try {
    const provider = new CortexOAuthClientProvider("fake_as_server_2", false);
    await expect(auth(provider, { serverUrl: as.origin })).rejects.toThrow(/not connected via OAuth/);
  } finally {
    as.stop();
  }
});
