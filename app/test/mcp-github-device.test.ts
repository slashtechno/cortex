// Built-in MCP servers (registry.ts's BUILTIN_SERVERS) and GitHub's device-flow OAuth
// (mcp/githubDeviceAuth.ts, routes/mcp.ts's /oauth/device/* routes) — real HTTP round trips
// against the in-process app, same fixture/pattern as mcp-oauth.test.ts. GitHub's own
// endpoints are stubbed via a narrow global fetch override (pass-through for everything else,
// including this test's own calls into the local app server).
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";

process.env.CORTEX_GITHUB_OAUTH_CLIENT_ID = "test-client-id";

const { default: app } = await import("../src/index.ts");
const { deleteVaultSecret } = await import("../src/vault/vault.ts");
const { listMcpServers, removeMcpServer, isBuiltinMcpServer } = await import("../src/mcp/registry.ts");

const server = Bun.serve({ port: 0, fetch: app.fetch, idleTimeout: 0 });
const base = `http://localhost:${server.port}`;

// Own X-Forwarded-For identity — see auth.test.ts's comment on why every test file needs its
// own, sharing one DB/rate-limit bucket under the shared fixture.
const IP = "10.0.0.3";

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

afterAll(async () => {
  server.stop(true);
  await deleteVaultSecret("mcp_oauth_state:github");
});

test("github and exa are always present and marked builtin, regardless of config overrides", async () => {
  const servers = await listMcpServers();
  const github = servers.find((s) => s.id === "github");
  const exa = servers.find((s) => s.id === "exa");
  expect(github?.builtin).toBe(true);
  expect(exa?.builtin).toBe(true);
  expect(exa?.authMode).toBe("headers");
});

test("a config override on a builtin wins over its default (e.g. fixing a stale authMode), but the id/builtin flag survive", async () => {
  const { upsertMcpServer } = await import("../src/mcp/registry.ts");
  await upsertMcpServer("github", {
    url: "https://api.githubcopilot.com/mcp/readonly",
    authMode: "github-device",
    enabled: true,
    defaultSafe: true,
  });
  const github = (await listMcpServers()).find((s) => s.id === "github");
  expect(github?.authMode).toBe("github-device");
  expect(github?.builtin).toBe(true);
});

test("builtin servers can't be removed — removeMcpServer() and the DELETE route both refuse", async () => {
  expect(isBuiltinMcpServer("github")).toBe(true);
  expect(await removeMcpServer("github")).toBe(false);

  const res = await fetch(`${base}/api/mcp/servers/github`, { method: "DELETE", headers: { Cookie: sessionCookie } });
  expect(res.status).toBe(404);
  expect((await res.json()).error).toContain("built-in");

  // Still listed afterward — the DELETE genuinely didn't remove it.
  const servers = await listMcpServers();
  expect(servers.some((s) => s.id === "github")).toBe(true);
});

test("a non-builtin server remains fully removable", async () => {
  await fetch(`${base}/api/mcp/servers/scratch_server`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: sessionCookie },
    body: JSON.stringify({ url: "https://mcp.example.com/mcp" }),
  });
  expect(isBuiltinMcpServer("scratch_server")).toBe(false);
  const res = await fetch(`${base}/api/mcp/servers/scratch_server`, { method: "DELETE", headers: { Cookie: sessionCookie } });
  expect(res.status).toBe(200);
});

// --- Device flow: github.com's own endpoints are stubbed, everything else passes through ---
const originalFetch = globalThis.fetch;
let deviceCodeResponse: Record<string, unknown> = {};
let tokenResponse: Record<string, unknown> = {};

function installGithubFetchStub() {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url === "https://github.com/login/device/code") {
      return Response.json(deviceCodeResponse);
    }
    if (url === "https://github.com/login/oauth/access_token") {
      return Response.json(tokenResponse);
    }
    return originalFetch(input, init);
  }) as typeof fetch;
}

afterEach(async () => {
  globalThis.fetch = originalFetch;
  await deleteVaultSecret("mcp_oauth_state:github");
});

test("device/start requests a code from GitHub and returns it (not the raw device_code) to the browser", async () => {
  installGithubFetchStub();
  deviceCodeResponse = {
    device_code: "dc-1",
    user_code: "ABCD-1234",
    verification_uri: "https://github.com/login/device",
    expires_in: 900,
    interval: 1,
  };

  const res = await fetch(`${base}/api/mcp/servers/github/oauth/device/start`, {
    method: "POST",
    headers: { Cookie: sessionCookie },
  });
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.userCode).toBe("ABCD-1234");
  expect(body.verificationUri).toBe("https://github.com/login/device");
  expect(body).not.toHaveProperty("deviceCode"); // the device_code itself stays server-side
});

test("device/poll: authorization_pending keeps status pending, then a real token connects", async () => {
  installGithubFetchStub();
  deviceCodeResponse = { device_code: "dc-2", user_code: "WXYZ-5678", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 1 };
  await fetch(`${base}/api/mcp/servers/github/oauth/device/start`, { method: "POST", headers: { Cookie: sessionCookie } });

  tokenResponse = { error: "authorization_pending" };
  let res = await fetch(`${base}/api/mcp/servers/github/oauth/device/poll`, { method: "POST", headers: { Cookie: sessionCookie } });
  expect((await res.json()).status).toBe("pending");

  let status = await fetch(`${base}/api/mcp/servers/github/oauth/status`, { headers: { Cookie: sessionCookie } });
  expect((await status.json()).connected).toBe(false);

  tokenResponse = { access_token: "gho_test123", token_type: "bearer" };
  res = await fetch(`${base}/api/mcp/servers/github/oauth/device/poll`, { method: "POST", headers: { Cookie: sessionCookie } });
  expect((await res.json()).status).toBe("connected");

  status = await fetch(`${base}/api/mcp/servers/github/oauth/status`, { headers: { Cookie: sessionCookie } });
  expect((await status.json()).connected).toBe(true);
});

test("device/poll: access_denied clears the pending flow and reports an error", async () => {
  installGithubFetchStub();
  deviceCodeResponse = { device_code: "dc-3", user_code: "DENY-0000", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 1 };
  await fetch(`${base}/api/mcp/servers/github/oauth/device/start`, { method: "POST", headers: { Cookie: sessionCookie } });

  tokenResponse = { error: "access_denied", error_description: "The user denied the request" };
  const res = await fetch(`${base}/api/mcp/servers/github/oauth/device/poll`, { method: "POST", headers: { Cookie: sessionCookie } });
  const body = await res.json();
  expect(body.status).toBe("error");
  expect(body.error).toContain("denied");

  // Pending flow is gone — polling again with no restart reports "no pending" rather than
  // silently retrying a dead device code forever.
  const again = await fetch(`${base}/api/mcp/servers/github/oauth/device/poll`, { method: "POST", headers: { Cookie: sessionCookie } });
  expect(again.status).toBe(400);
});
