// MCP OAuth support: routes/mcp.ts's oauth endpoints (real HTTP round trips
// against the in-process app, shared DB/auth/vault fixture — see
// app/test/setup.ts and app/test/auth.test.ts for the pattern), plus a
// second suite that drives mcp/oauth.ts's CortexOAuthClientProvider
// straight through the SDK's `auth()` orchestrator against a real local
// fake authorization server (Bun.serve, no cortex route in the path — so
// urlSafety's loopback guard, which correctly refuses 127.0.0.1 for a real
// MCP server URL, doesn't apply here and doesn't need working around).
import { afterAll, expect, test } from "bun:test";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";

const { default: app } = await import("../src/index.ts");
const { setVaultSecret, getVaultSecret } = await import("../src/vault/vault.ts");
const { upsertMcpServer, removeMcpServer } = await import("../src/mcp/registry.ts");
const { CortexOAuthClientProvider } = await import("../src/mcp/oauth.ts");

const server = Bun.serve({ port: 0, fetch: app.fetch, idleTimeout: 0 });
const base = `http://localhost:${server.port}`;

// Own X-Forwarded-For identity — see auth.test.ts's comment on why every
// test file needs its own, sharing one DB/rate-limit bucket under the
// shared fixture.
const IP = "10.0.0.2";

let sessionCookie: string;

function extractCookie(res: Response, name: string): string | undefined {
  const raw = res.headers.getSetCookie?.() ?? [res.headers.get("set-cookie") ?? ""];
  for (const c of raw) if (c.startsWith(`${name}=`)) return c.split(";")[0];
  return undefined;
}

test("login", async () => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "testpass123" }),
  });
  expect(res.status).toBe(200);
  sessionCookie = extractCookie(res, "cortex_session")!;
  expect(sessionCookie).toBeTruthy();
});

afterAll(() => {
  server.stop(true);
});

test("PUT persists authMode: oauth, GET returns it", async () => {
  const res = await fetch(`${base}/api/mcp/servers/oauth_test`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: sessionCookie },
    body: JSON.stringify({ url: "https://mcp.example.com/mcp", authMode: "oauth" }),
  });
  expect(res.status).toBe(200);
  const body = await res.json();
  const entry = body.servers.find((s: { id: string }) => s.id === "oauth_test");
  expect(entry.authMode).toBe("oauth");
});

test("a PUT that omits authMode preserves the server's existing authMode, doesn't reset it to headers", async () => {
  let res = await fetch(`${base}/api/mcp/servers/oauth_test`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: sessionCookie },
    body: JSON.stringify({ url: "https://mcp.example.com/mcp", description: "edited, authMode omitted" }),
  });
  expect(res.status).toBe(200);
  const body = await res.json();
  const entry = body.servers.find((s: { id: string }) => s.id === "oauth_test");
  expect(entry.authMode).toBe("oauth");
  expect(entry.description).toBe("edited, authMode omitted");
});

test("oauth/status is false before any token is saved, true after, false after disconnect", async () => {
  let res = await fetch(`${base}/api/mcp/servers/oauth_test/oauth/status`, { headers: { Cookie: sessionCookie } });
  expect((await res.json()).connected).toBe(false);

  // Seed a token blob directly — same storage mcp/oauth.ts's saveTokens()
  // would write, without driving a real remote authorization server.
  await setVaultSecret("mcp_oauth_state:oauth_test", JSON.stringify({ tokens: { access_token: "at-123", token_type: "bearer" } }));

  res = await fetch(`${base}/api/mcp/servers/oauth_test/oauth/status`, { headers: { Cookie: sessionCookie } });
  expect((await res.json()).connected).toBe(true);

  res = await fetch(`${base}/api/mcp/servers/oauth_test/oauth/disconnect`, { method: "POST", headers: { Cookie: sessionCookie } });
  expect(res.status).toBe(200);

  res = await fetch(`${base}/api/mcp/servers/oauth_test/oauth/status`, { headers: { Cookie: sessionCookie } });
  expect((await res.json()).connected).toBe(false);
  expect(await getVaultSecret("mcp_oauth_state:oauth_test")).toBeUndefined();
});

test("oauth callback rejects a missing state (redirects with oauth=error, doesn't save tokens)", async () => {
  const res = await fetch(`${base}/api/mcp/oauth/callback/oauth_test?code=whatever`, {
    headers: { Cookie: sessionCookie },
    redirect: "manual",
  });
  expect(res.status).toBe(302);
  const location = res.headers.get("location")!;
  expect(location).toContain("oauth=error");
  expect(await getVaultSecret("mcp_oauth_state:oauth_test")).toBeUndefined();
});

test("oauth callback rejects a state that doesn't match the one /oauth/start recorded", async () => {
  await setVaultSecret("mcp_oauth_state:oauth_test", JSON.stringify({ pendingState: "the-real-state", pendingCodeVerifier: "verifier" }));
  const res = await fetch(`${base}/api/mcp/oauth/callback/oauth_test?code=whatever&state=attacker-supplied-state`, {
    headers: { Cookie: sessionCookie },
    redirect: "manual",
  });
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toContain("oauth=error");
  // Confirms the callback didn't proceed to attempt a token exchange:
  // pendingState is left untouched (a successful/attempted exchange would
  // have cleared it via clearPendingOAuthFlow).
  const stored = JSON.parse((await getVaultSecret("mcp_oauth_state:oauth_test"))!);
  expect(stored.pendingState).toBe("the-real-state");
});

test("oauth callback passes through an explicit error= from the authorization server", async () => {
  const res = await fetch(`${base}/api/mcp/oauth/callback/oauth_test?error=access_denied`, {
    headers: { Cookie: sessionCookie },
    redirect: "manual",
  });
  expect(res.status).toBe(302);
  const location = res.headers.get("location")!;
  expect(location).toContain("oauth=error");
  expect(location).toContain("access_denied");
});

test("cleanup: remove the test server and any leftover oauth state", async () => {
  await removeMcpServer("oauth_test");
  await fetch(`${base}/api/mcp/servers/oauth_test/oauth/disconnect`, { method: "POST", headers: { Cookie: sessionCookie } });
});

// --- Full SDK flow against a real (local, fake) authorization server ---
// Proves discovery -> dynamic client registration -> PKCE authorization
// request -> code exchange -> refresh all actually work through
// CortexOAuthClientProvider, not just that the provider's storage methods
// round-trip. No cortex route involved (see file header).
test("full OAuth flow: discovery, DCR, PKCE authorize URL, code exchange, and refresh", async () => {
  let registeredClientId: string | undefined;
  let issuedAccessToken = "at-first";
  let tokenRequestCount = 0;

  const fakeAS = Bun.serve({
    port: 0,
    fetch: async (req): Promise<Response> => {
      const url = new URL(req.url);
      if (url.pathname === "/.well-known/oauth-protected-resource") {
        return new Response("not found", { status: 404 });
      }
      if (url.pathname === "/.well-known/oauth-authorization-server") {
        return Response.json({
          issuer: fakeASOrigin(),
          authorization_endpoint: `${fakeASOrigin()}/authorize`,
          token_endpoint: `${fakeASOrigin()}/token`,
          registration_endpoint: `${fakeASOrigin()}/register`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
        });
      }
      if (url.pathname === "/register" && req.method === "POST") {
        const body = (await req.json()) as Record<string, unknown>;
        registeredClientId = "dcr-client-1";
        return Response.json({ ...body, client_id: registeredClientId, client_id_issued_at: Math.floor(Date.now() / 1000) });
      }
      if (url.pathname === "/token" && req.method === "POST") {
        tokenRequestCount++;
        const form = new URLSearchParams(await req.text());
        if (!form.get("client_id")) return new Response("invalid_client", { status: 400 });
        if (form.get("grant_type") === "authorization_code") {
          if (!form.get("code_verifier") || !form.get("code")) {
            return Response.json({ error: "invalid_grant" }, { status: 400 });
          }
          issuedAccessToken = `at-${tokenRequestCount}`;
          return Response.json({ access_token: issuedAccessToken, refresh_token: "rt-1", token_type: "bearer", expires_in: 3600 });
        }
        if (form.get("grant_type") === "refresh_token") {
          if (form.get("refresh_token") !== "rt-1") return Response.json({ error: "invalid_grant" }, { status: 400 });
          issuedAccessToken = `at-${tokenRequestCount}`;
          return Response.json({ access_token: issuedAccessToken, refresh_token: "rt-1", token_type: "bearer", expires_in: 3600 });
        }
        return Response.json({ error: "unsupported_grant_type" }, { status: 400 });
      }
      return new Response("not found", { status: 404 });
    },
  });
  function fakeASOrigin() {
    return `http://localhost:${fakeAS.port}`;
  }

  try {
    const provider = new CortexOAuthClientProvider("fake_as_server", true);

    // Step 1: no tokens yet -> discovery + DCR + PKCE -> REDIRECT.
    const first = await auth(provider, { serverUrl: fakeASOrigin() });
    expect(first).toBe("REDIRECT");
    expect(registeredClientId).toBe("dcr-client-1");
    expect(provider.lastAuthorizationUrl).toBeTruthy();
    const authUrl = new URL(provider.lastAuthorizationUrl!);
    expect(authUrl.origin).toBe(fakeASOrigin());
    expect(authUrl.pathname).toBe("/authorize");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authUrl.searchParams.get("code_challenge")).toBeTruthy();
    expect(authUrl.searchParams.get("client_id")).toBe("dcr-client-1");
    expect(authUrl.searchParams.get("redirect_uri")).toBe(provider.redirectUrl);
    const state = authUrl.searchParams.get("state")!;
    expect(state).toBeTruthy();

    // Step 2: exchange a (fabricated) authorization code — the fake AS
    // doesn't validate it against a real /authorize-issued code, but does
    // require code + code_verifier to be present, proving our provider
    // actually persisted and re-supplied the PKCE verifier saved in step 1.
    const exchanged = await auth(provider, { serverUrl: fakeASOrigin(), authorizationCode: "fabricated-code" });
    expect(exchanged).toBe("AUTHORIZED");
    const tokensAfterExchange = await provider.tokens();
    expect(tokensAfterExchange?.access_token).toBe("at-1");
    expect(tokensAfterExchange?.refresh_token).toBe("rt-1");

    // Step 3: calling auth() again with no code and a saved refresh_token
    // transparently refreshes rather than starting a new flow.
    const refreshed = await auth(provider, { serverUrl: fakeASOrigin() });
    expect(refreshed).toBe("AUTHORIZED");
    expect(tokenRequestCount).toBe(2);
    const tokensAfterRefresh = await provider.tokens();
    expect(tokensAfterRefresh?.access_token).toBe("at-2");
    expect(tokensAfterRefresh?.access_token).not.toBe(tokensAfterExchange?.access_token);
  } finally {
    fakeAS.stop(true);
    const { deleteVaultSecret } = await import("../src/vault/vault.ts");
    await deleteVaultSecret("mcp_oauth_state:fake_as_server");
  }
}, 15_000);

// Proves the actual wiring, not just its two halves in isolation:
// connectMcpServer's authProvider branch (mcp/client.ts) really does send
// the token CortexOAuthClientProvider hands back as the Authorization
// header on the real MCP connection, not just during the OAuth dance
// itself. This is the seam registry.ts's loadServerTools and routes/mcp.ts's
// "test connection" both go through when authMode is "oauth".
test("connectMcpServer with an OAuth authProvider sends the stored access token to a real MCP server", async () => {
  const REQUIRED_TOKEN = "correct-access-token";
  const mcpServer = new McpServer({ name: "fake-mcp", version: "1.0.0" });
  mcpServer.registerTool("ping", { description: "replies pong", inputSchema: {} }, async () => ({
    content: [{ type: "text", text: "pong" }],
  }));
  // Stateful (real session ID), not the stateless default — the client
  // makes more than one request (initialize, then tools/list) against the
  // same transport instance, which stateless mode explicitly disallows
  // ("Stateless transport cannot be reused across requests").
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: () => crypto.randomUUID() });
  await mcpServer.connect(transport);

  const fakeMcp = Bun.serve({
    port: 0,
    fetch: (req) => {
      if (req.headers.get("authorization") !== `Bearer ${REQUIRED_TOKEN}`) {
        return new Response("unauthorized", { status: 401 });
      }
      return transport.handleRequest(req);
    },
  });

  await setVaultSecret("mcp_oauth_state:wiring_test", JSON.stringify({ tokens: { access_token: REQUIRED_TOKEN, token_type: "bearer" } }));

  try {
    const { connectMcpServer, listMcpTools } = await import("../src/mcp/client.ts");
    const provider = new CortexOAuthClientProvider("wiring_test", false);
    const client = await connectMcpServer({ url: `http://localhost:${fakeMcp.port}/`, authProvider: provider });
    const tools = await listMcpTools(client);
    expect(tools.map((t) => t.name)).toContain("ping");
  } finally {
    fakeMcp.stop(true);
    const { deleteVaultSecret } = await import("../src/vault/vault.ts");
    await deleteVaultSecret("mcp_oauth_state:wiring_test");
  }
}, 15_000);

test("non-interactive provider refuses to start a new authorization flow (no tokens, no refresh_token)", async () => {
  const provider = new CortexOAuthClientProvider("fake_as_server_2", false);
  const fakeAS = Bun.serve({
    port: 0,
    fetch: (req): Response | Promise<Response> => {
      const url = new URL(req.url);
      if (url.pathname === "/.well-known/oauth-protected-resource") return new Response("not found", { status: 404 });
      if (url.pathname === "/.well-known/oauth-authorization-server") {
        return Response.json({
          issuer: `http://localhost:${fakeAS.port}`,
          authorization_endpoint: `http://localhost:${fakeAS.port}/authorize`,
          token_endpoint: `http://localhost:${fakeAS.port}/token`,
          registration_endpoint: `http://localhost:${fakeAS.port}/register`,
          response_types_supported: ["code"],
        });
      }
      if (url.pathname === "/register" && req.method === "POST") {
        return req.json().then((body) => Response.json({ ...(body as object), client_id: "dcr-client-2" }));
      }
      return new Response("not found", { status: 404 });
    },
  });
  try {
    await expect(auth(provider, { serverUrl: `http://localhost:${fakeAS.port}` })).rejects.toThrow(/not connected via OAuth/);
  } finally {
    fakeAS.stop(true);
    const { deleteVaultSecret } = await import("../src/vault/vault.ts");
    await deleteVaultSecret("mcp_oauth_state:fake_as_server_2");
  }
});
