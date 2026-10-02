import { afterAll, expect, test } from "bun:test";
import { mockSrcModule } from "../helpers/mockModule.ts";
import { startAuthedServer } from "../helpers/routeServer.ts";

let closed = 0;
const fakeClient = { close: async () => void closed++ };
let listFails = false;

await mockSrcModule("mcp/registry.ts", () => ({ pruneOrphanedToolOverrides: async () => {} }) as any);
await mockSrcModule("mcp/urlSafety.ts", () => ({ assertSafeMcpUrl: async () => {} }) as any);
await mockSrcModule("mcp/client.ts", () => ({
  connectMcpServer: async () => fakeClient,
  listMcpTools: async () => {
    if (listFails) throw new Error("list failed");
    return [{ name: "t1", description: "d" }];
  },
}) as any);

const ctx = await startAuthedServer();
afterAll(() => ctx.stop());

test("test-connection closes the MCP client on success and on failure", async () => {
  closed = 0;
  listFails = false;
  expect((await ctx.api("/mcp/servers/exa/test", { method: "POST" })).status).toBe(200);
  expect(closed).toBe(1);
  listFails = true;
  expect((await ctx.api("/mcp/servers/exa/test", { method: "POST" })).status).toBe(502);
  expect(closed).toBe(2);
});

test("the live tool list closes the MCP client on success and on failure", async () => {
  closed = 0;
  listFails = false;
  expect((await ctx.api("/mcp/servers/exa/tools")).status).toBe(200);
  expect(closed).toBe(1);
  listFails = true;
  expect((await ctx.api("/mcp/servers/exa/tools")).status).toBe(502);
  expect(closed).toBe(2);
});
