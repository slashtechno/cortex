// MCP server config persistence (add/list/remove) — the surface the MCP
// page and routes/mcp.ts sit on top of. Shared DB/auth/vault fixture.
import { expect, test } from "bun:test";

const { listMcpServers, upsertMcpServer, removeMcpServer } = await import("../src/mcp/registry.ts");

test("upsert/list/remove round-trip", async () => {
  await upsertMcpServer("test_server", { url: "https://mcp.example.com/mcp", secrets: ["EXAMPLE_TOKEN"] });
  let servers = await listMcpServers();
  const entry = servers.find((s) => s.id === "test_server");
  expect(entry).toBeTruthy();
  expect(entry?.url).toBe("https://mcp.example.com/mcp");
  expect(entry?.enabled).toBe(true);
  expect(entry?.defaultSafe).toBe(false);

  const removed = await removeMcpServer("test_server");
  expect(removed).toBe(true);
  servers = await listMcpServers();
  expect(servers.find((s) => s.id === "test_server")).toBeUndefined();
});

test("removing an unknown server returns false", async () => {
  expect(await removeMcpServer("does_not_exist")).toBe(false);
});
