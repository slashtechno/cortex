// Each tool of an enabled connection is a tool named mcp__<service>__<tool>, gated and run by its own policy; a large service's tools are deferred.
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import { Type, validateToolArguments } from "@earendil-works/pi-ai";
import * as clientModule from "../../src/mcp/client.ts";
import * as urlSafety from "../../src/mcp/urlSafety.ts";
import { forgetServerListing, getMcpServer, listMcpServers, removeMcpServer, upsertMcpServer } from "../../src/mcp/registry.ts";
import { connectionToolName, connectionTools, deferral, serviceNameConflict, serviceToolName } from "../../src/runtime/tools/connections.ts";
import type { ToolContext } from "../../src/runtime/toolSpec.ts";

const ID = "svc_tools_test";
const URL_ = "https://mcp.example.com/mcp";
const calls: { name: string; args: unknown }[] = [];
let listed = [
  { name: "search", description: "Search the web.", inputSchema: { type: "object", properties: { query: { type: "string" }, limit: { type: "number" } }, required: ["query"] } },
  { name: "wipe", description: "Delete everything.", inputSchema: { type: "object" } },
];
const fakeClient = {
  listTools: async () => ({ tools: listed }),
  callTool: async (c: { name: string; arguments: unknown }) => {
    calls.push({ name: c.name, args: c.arguments });
    return { content: [{ type: "text", text: "x".repeat(50) }] };
  },
  close: async () => {},
};
const spies = [
  spyOn(clientModule, "connectMcpServer").mockImplementation((async () => fakeClient) as never),
  spyOn(urlSafety, "assertSafeMcpUrl").mockImplementation(async () => {}),
];
const save = (extra: object = {}) => upsertMcpServer(ID, { url: URL_, defaultPolicy: "allow", tools: { wipe: { policy: "deny" } }, ...extra });
beforeAll(() => save());
afterEach(() => {
  calls.length = 0;
  forgetServerListing(ID);
});
afterAll(async () => {
  spies.forEach((s) => s.mockRestore());
  await removeMcpServer(ID);
});

const ctx = { profile: { toolResultChars: 20 } } as unknown as ToolContext;
const mine = async () => (await connectionTools()).filter((t) => t.name.startsWith(`mcp__${ID}__`));
const search = async () => (await mine()).find((t) => t.name === `mcp__${ID}__search`)!;

test("each usable tool is named after its service, shows the service's own schema, and a denied tool has none", async () => {
  const specs = await mine();
  expect(specs.map((s) => s.name)).toEqual([`mcp__${ID}__search`]);
  expect(specs[0]!.parameters).toEqual(listed[0]!.inputSchema);
  expect(specs[0]!.deferred).toBeUndefined();
});

test("a call reaches the service with its args and the result is cut to the profile's limit", async () => {
  const spec = await search();
  const r = await spec.run(spec.schema.parse({ query: "q" }), ctx);
  expect(calls).toEqual([{ name: "search", args: { query: "q" } }]);
  expect(r.text).toContain("30 more characters omitted");
});

test("the approval policy sees the service and tool, by the tool's own policy at call time", async () => {
  const spec = await search();
  expect(await spec.gate!({ query: "q" }, { sessionId: "s" })).toMatchObject({ kind: "connection-read", summary: `${ID}.search`, args: { query: "q" } });
  await save({ defaultPolicy: "ask" });
  expect(await spec.gate!({ query: "q" }, { sessionId: "s" })).toMatchObject({ kind: "connection-write" });
  await save({ defaultPolicy: "deny" });
  expect(await spec.gate!({ query: "q" }, { sessionId: "s" })).toBeNull();
  const r = await spec.run({ query: "q" }, ctx);
  expect(r.isError).toBe(true);
  expect(calls).toEqual([]);
  await save();
});

test("a disabled service has no tools", async () => {
  await save({ enabled: false });
  expect(await mine()).toEqual([]);
  await save({ enabled: true });
});

test("a service that cannot be listed has no tools for now and keeps its settings", async () => {
  const failing = spyOn(fakeClient, "listTools").mockRejectedValueOnce(new Error("down"));
  const quiet = spyOn(console, "error").mockImplementation(() => {});
  expect(await mine()).toEqual([]);
  failing.mockRestore();
  quiet.mockRestore();
  expect((await getMcpServer(ID))?.tools.wipe).toEqual({ policy: "deny" });
});

test("a service that fails is not asked again right away", async () => {
  const failing = spyOn(fakeClient, "listTools").mockRejectedValue(new Error("down"));
  expect(await mine()).toEqual([]);
  const asked = failing.mock.calls.length;
  expect(await mine()).toEqual([]);
  expect(failing.mock.calls.length).toBe(asked);
  failing.mockRestore();
  forgetServerListing(ID);
  expect((await mine()).length).toBe(1);
});

test("tools of a deferred service name the service for tool_search", async () => {
  await save({ deferTools: true });
  const spec = await search();
  expect(spec.deferred).toBe(true);
  expect(spec.group).toBe(`${ID}`);
  await save();
});

test("a tool the service stopped listing loses its setting", async () => {
  const before = listed;
  listed = [listed[0]!];
  await mine();
  expect((await getMcpServer(ID))?.tools.wipe).toBeUndefined();
  listed = before;
  await save();
});

test("a service's setting decides how its tools are offered, else only small models get them on demand when it has many", () => {
  expect(deferral({}, 10)).toBe(false);
  expect(deferral({}, 11)).toBe("small");
  expect(deferral({ deferTools: true }, 2)).toBe("always");
  expect(deferral({ deferTools: false }, 40)).toBe(false);
});

test("a service's deferral setting survives edits that do not mention it, and null clears it", async () => {
  await save({ deferTools: true });
  await upsertMcpServer(ID, { url: URL_ });
  expect((await getMcpServer(ID))?.deferTools).toBe(true);
  await upsertMcpServer(ID, { url: URL_, deferTools: null });
  expect((await getMcpServer(ID))?.deferTools).toBeUndefined();
  await save();
});

test("a long tool name keeps a hash so two with the same start stay different, and stays within 64 characters", () => {
  const a = connectionToolName("github", `${"x".repeat(80)}_one`);
  const b = connectionToolName("github", `${"x".repeat(80)}_two`);
  expect(a.length).toBeLessThanOrEqual(64);
  expect(a).not.toBe(b);
  expect(connectionToolName("My Service.v2", "Get-Thing")).toBe("mcp__my_service_v2__get_thing");
});

test("a service id that collides with another after cleanup is a visible conflict", () => {
  expect(serviceToolName("My Service.v2")).toBe("my_service_v2");
  expect(serviceNameConflict("A-b", ["a_b"])).toContain("Another connection");
  expect(serviceNameConflict("a_b", ["a_b"])).toBeNull();
  expect(serviceNameConflict("!!!", [])).toContain("letters or numbers");
});

test("schemas MCP servers commonly send compile as tool parameters", () => {
  const schemas = [
    { type: "object", properties: { urls: { type: "array", items: { type: "string" } }, n: { type: "number", default: 5 } }, required: ["urls"], additionalProperties: false },
    { type: "object", properties: { mode: { enum: ["a", "b"] }, x: { anyOf: [{ type: "string" }, { type: "null" }] } } },
    { type: "object", properties: { o: { $ref: "#/$defs/o" } }, $defs: { o: { type: "object", properties: { k: { type: "string" } } } } },
  ];
  for (const s of schemas) {
    const tool = { name: "t", description: "", parameters: Type.Unsafe(s) } as never;
    expect(() => validateToolArguments(tool, { type: "toolCall", id: "1", name: "t", arguments: { urls: ["u"] } })).not.toThrow();
  }
});
