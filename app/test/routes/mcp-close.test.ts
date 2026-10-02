import { afterAll, expect, mock, test } from "bun:test";

const realRegistry = await import("../../src/mcp/registry.ts");
const realUrlSafety = await import("../../src/mcp/urlSafety.ts");
const realClient = await import("../../src/mcp/client.ts");

// mock.restore() does not undo mock.module; the real exports are re-registered in afterAll.
const originalRealRegistry = { ...realRegistry };
const originalRealUrlSafety = { ...realUrlSafety };
const originalRealClient = { ...realClient };
let closed = 0;
const fakeClient = { close: async () => void closed++ };
let listFails = false;

mock.module("../../src/mcp/registry.ts", () => ({ ...realRegistry, pruneOrphanedToolOverrides: async () => {} }));
mock.module("../../src/mcp/urlSafety.ts", () => ({ ...realUrlSafety, assertSafeMcpUrl: async () => {} }));
mock.module("../../src/mcp/client.ts", () => ({
  ...realClient,
  connectMcpServer: async () => fakeClient,
  listMcpTools: async () => {
    if (listFails) throw new Error("list failed");
    return [{ name: "t1", description: "d" }];
  },
}));

const { startRouteServer } = await import("../helpers/routeServer.ts");
const ctx = await startRouteServer("10.7.5.1");
afterAll(() => {
  ctx.stop();
  mock.module("../../src/mcp/registry.ts", () => originalRealRegistry);
  mock.module("../../src/mcp/urlSafety.ts", () => originalRealUrlSafety);
  mock.module("../../src/mcp/client.ts", () => originalRealClient);
  mock.restore();
});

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
