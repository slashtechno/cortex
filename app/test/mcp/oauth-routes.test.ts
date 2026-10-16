// routes/mcp.ts over real HTTP: authMode persistence, OAuth status/disconnect, callback validation and tool-name conflicts.
import { afterAll, expect, test } from "bun:test";
import { startAuthedServer } from "../helpers/routeServer.ts";

const { setVaultSecret, getVaultSecret, deleteVaultSecret } = await import("../../src/vault/vault.ts");
const { removeMcpServer } = await import("../../src/mcp/registry.ts");

const ctx = await startAuthedServer();
const { base, cookie: sessionCookie } = ctx;

afterAll(async () => {
  ctx.stop();
  await removeMcpServer("oauth_test");
  await deleteVaultSecret("mcp_oauth_state:oauth_test");
});

test("PUT persists authMode: oauth, GET returns it", async () => {
  const res = await fetch(`${base}/api/mcp/servers/oauth_test`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: sessionCookie },
    body: JSON.stringify({ url: "https://8.8.8.8/mcp", authMode: "oauth" }),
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
    body: JSON.stringify({ url: "https://8.8.8.8/mcp", description: "edited, authMode omitted" }),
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


test("PUT refuses a connection whose name is the same as another's after cleanup, and one with no letters", async () => {
  const put = (id: string) =>
    fetch(`${base}/api/mcp/servers/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: sessionCookie },
      body: JSON.stringify({ url: "https://8.8.8.8/mcp" }),
    });
  expect((await put("name_clash")).status).toBe(200);
  const clash = await put("Name-Clash");
  expect(clash.status).toBe(400);
  expect((await clash.json()).error).toContain("Another connection");
  const bare = await put("!!!");
  expect(bare.status).toBe(400);
  expect((await bare.json()).error).toContain("letters or numbers");
  await fetch(`${base}/api/mcp/servers/name_clash`, { method: "DELETE", headers: { Cookie: sessionCookie } });
});
