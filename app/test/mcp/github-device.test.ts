// Built-in MCP servers and GitHub's device-flow OAuth routes over real HTTP. GitHub's own endpoints are stubbed.
import { afterAll, afterEach, expect, test } from "bun:test";
import { startAuthedServer } from "../helpers/routeServer.ts";
import { useFetchStub } from "../helpers/stubFetch.ts";

process.env.CORTEX_GITHUB_OAUTH_CLIENT_ID = "test-client-id";

const { deleteVaultSecret } = await import("../../src/vault/vault.ts");
const { listMcpServers, removeMcpServer, isBuiltinMcpServer } = await import("../../src/mcp/registry.ts");

const ctx = await startAuthedServer();
const { base, cookie: sessionCookie } = ctx;

afterAll(async () => {
  ctx.stop();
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
  const { upsertMcpServer } = await import("../../src/mcp/registry.ts");
  await upsertMcpServer("github", {
    url: "https://api.githubcopilot.com/mcp/readonly",
    authMode: "github-device",
    enabled: true,
    defaultPolicy: "allow",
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

  const servers = await listMcpServers();
  expect(servers.some((s) => s.id === "github")).toBe(true);
});

test("a non-builtin server remains fully removable", async () => {
  await fetch(`${base}/api/mcp/servers/scratch_server`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: sessionCookie },
    body: JSON.stringify({ url: "https://8.8.8.8/mcp" }),
  });
  expect(isBuiltinMcpServer("scratch_server")).toBe(false);
  const res = await fetch(`${base}/api/mcp/servers/scratch_server`, { method: "DELETE", headers: { Cookie: sessionCookie } });
  expect(res.status).toBe(200);
});

let deviceCodeResponse: Record<string, unknown> = {};
let tokenResponse: Record<string, unknown> = {};

const stub = useFetchStub();
const installGithubFetchStub = () =>
  stub([
    ["https://github.com/login/device/code", () => Response.json(deviceCodeResponse)],
    ["https://github.com/login/oauth/access_token", () => Response.json(tokenResponse)],
  ]);

afterEach(async () => {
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

  // The pending flow is gone, so polling again reports no pending flow.
  const again = await fetch(`${base}/api/mcp/servers/github/oauth/device/poll`, { method: "POST", headers: { Cookie: sessionCookie } });
  expect(again.status).toBe(400);
});
