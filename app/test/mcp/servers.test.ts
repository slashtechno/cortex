// MCP server config persistence (add/list/remove) — the surface the MCP
// page and routes/mcp.ts sit on top of. Shared DB/auth/vault fixture.
import { expect, test } from "bun:test";

const { listMcpServers, upsertMcpServer, removeMcpServer, resolveHeaders } = await import("../../src/mcp/registry.ts");
const { setVaultSecret } = await import("../../src/vault/vault.ts");

test("upsert/list/remove round-trip", async () => {
  await upsertMcpServer("test_server", { url: "https://mcp.example.com/mcp", secrets: ["EXAMPLE_TOKEN"] });
  let servers = await listMcpServers();
  const entry = servers.find((s) => s.id === "test_server");
  expect(entry).toBeTruthy();
  expect(entry?.url).toBe("https://mcp.example.com/mcp");
  expect(entry?.enabled).toBe(true);
  expect(entry?.defaultPolicy).toBeUndefined();

  const removed = await removeMcpServer("test_server");
  expect(removed).toBe(true);
  servers = await listMcpServers();
  expect(servers.find((s) => s.id === "test_server")).toBeUndefined();
});

test("removing an unknown server returns false", async () => {
  expect(await removeMcpServer("does_not_exist")).toBe(false);
});

test("resolveHeaders defaults every secret to Authorization: Bearer", async () => {
  await setVaultSecret("MCP_TEST_KEY", "sk-abc123");
  const headers = await resolveHeaders(["MCP_TEST_KEY"]);
  expect(headers).toEqual({ Authorization: "Bearer sk-abc123" });
});

test("resolveHeaders uses the explicit override header when set", async () => {
  await setVaultSecret("MCP_TEST_EXA", "exa-key-456");
  const headers = await resolveHeaders(["MCP_TEST_EXA"], { MCP_TEST_EXA: "x-api-key" });
  expect(headers).toEqual({ "x-api-key": "exa-key-456" });
});

test("resolveHeaders skips secrets with no value in the vault", async () => {
  const headers = await resolveHeaders(["MCP_TEST_MISSING"]);
  expect(headers).toEqual({});
});

test("resolveHeaders throws instead of silently dropping a colliding secret", async () => {
  await setVaultSecret("MCP_TEST_A", "value-a");
  await setVaultSecret("MCP_TEST_B", "value-b");
  await expect(resolveHeaders(["MCP_TEST_A", "MCP_TEST_B"])).rejects.toThrow(/both resolve to the "Authorization" header/);
});

test("a service default can be set and cleared", async () => {
  const { upsertMcpServer, removeMcpServer, getMcpServer } = await import("../../src/mcp/registry.ts");
  await upsertMcpServer("policy_clear", { url: "https://mcp.example.com/mcp", defaultPolicy: "deny" });
  expect((await getMcpServer("policy_clear"))?.defaultPolicy).toBe("deny");
  await upsertMcpServer("policy_clear", { url: "https://mcp.example.com/mcp", defaultPolicy: null });
  expect((await getMcpServer("policy_clear"))?.defaultPolicy).toBeUndefined();
  await removeMcpServer("policy_clear");
});
