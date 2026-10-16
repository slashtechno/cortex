import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import * as clientModule from "../../src/mcp/client.ts";
import * as urlSafety from "../../src/mcp/urlSafety.ts";
import { getMcpServer, listAllServerTools, callServerTool, removeMcpServer, upsertMcpServer, withMcpClient } from "../../src/mcp/registry.ts";

const ID = "registry_close_test";

let opened = 0;
let closed = 0;
const fakeClient = {
  listTools: async () => ({ tools: [{ name: "ping", description: "d", inputSchema: { type: "object" } }] }),
  callTool: async () => ({ content: [{ type: "text", text: "pong" }] }),
  close: async () => void closed++,
};
const connectSpy = spyOn(clientModule, "connectMcpServer").mockImplementation((async () => {
  opened++;
  return fakeClient;
}) as never);
const safeSpy = spyOn(urlSafety, "assertSafeMcpUrl").mockImplementation(async () => {});

afterEach(async () => {
  await removeMcpServer(ID);
  opened = 0;
  closed = 0;
});
afterAll(() => {
  connectSpy.mockRestore();
  safeSpy.mockRestore();
});

test("an edit that omits enabled keeps a disabled server disabled", async () => {
  await upsertMcpServer(ID, { url: "https://mcp.example.com/mcp", enabled: false, defaultPolicy: "allow" });
  await upsertMcpServer(ID, { url: "https://mcp.example.com/mcp", description: "edited" });
  const entry = await getMcpServer(ID);
  expect(entry?.enabled).toBe(false);
  expect(entry?.defaultPolicy).toBe("allow");
  expect(entry?.description).toBe("edited");
});

test("getMcpServer returns undefined for an unknown id", async () => {
  expect(await getMcpServer("no_such_server")).toBeUndefined();
});

test("withMcpClient closes the client when the callback succeeds and when it throws", async () => {
  await upsertMcpServer(ID, { url: "https://mcp.example.com/mcp" });
  const entry = (await getMcpServer(ID))!;
  expect(await withMcpClient(entry, async () => "ok")).toBe("ok");
  expect(closed).toBe(1);
  await expect(withMcpClient(entry, async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
  expect(closed).toBe(2);
});

test("listing tools leaves no client open, and each tool call opens and closes its own", async () => {
  await upsertMcpServer(ID, { url: "https://mcp.example.com/mcp", defaultPolicy: "allow" });
  const loaded = (await listAllServerTools()).find((r) => r.server.id === ID)!;
  expect(loaded.error).toBeUndefined();
  expect(loaded.tools[0]!.name).toBe("ping");
  expect(opened).toBe(closed);
  const before = opened;
  const out = await callServerTool(ID, "ping", {});
  expect(out).toEqual([{ type: "text", text: "pong" }]);
  expect(opened).toBe(before + 1);
  expect(closed).toBe(opened);
});
