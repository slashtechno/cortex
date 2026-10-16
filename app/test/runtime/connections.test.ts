// Each enabled connection is a tool named after it (it lists its tools, calls one by name, says what is wrong on a miss), and connection_search finds tools across them.
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import * as clientModule from "../../src/mcp/client.ts";
import * as urlSafety from "../../src/mcp/urlSafety.ts";
import { removeMcpServer, upsertMcpServer } from "../../src/mcp/registry.ts";
import { serviceToolConflict, serviceToolName, connectionTools } from "../../src/runtime/tools/connections.ts";
import type { ToolContext } from "../../src/runtime/toolSpec.ts";

const ID = "svc_tools_test";
const calls: { name: string; args: unknown }[] = [];
const fakeClient = {
  listTools: async () => ({
    tools: [
      { name: "search", description: "Search the web.\nSecond line.", inputSchema: { type: "object", properties: { query: { type: "string" }, limit: { type: "number" } }, required: ["query"] } },
      { name: "wipe", description: "Delete everything.", inputSchema: { type: "object" } },
    ],
  }),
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
afterAll(() => spies.forEach((s) => s.mockRestore()));
beforeAll(() => upsertMcpServer(ID, { url: "https://mcp.example.com/mcp", description: "Example search.", defaultPolicy: "allow", tools: { wipe: { policy: "deny" } } }));
afterEach(() => void (calls.length = 0));
afterAll(() => removeMcpServer(ID));

const ctx = { profile: { toolResultChars: 20 } } as unknown as ToolContext;
const mine = async () => (await connectionTools(["bash"])).find((t) => t.name === ID)!;

test("a service is a tool named after it, and its description says what it is and how to call it", async () => {
  const spec = await mine();
  expect(spec.description).toContain(`${ID} (Example search.)`);
  expect(spec.description).toContain(`${ID}({"tool":"<tool>","args":{...}})`);
});

test("calling it with no tool, or a wrong one, lists the tools that can be called and leaves out denied ones", async () => {
  const spec = await mine();
  for (const args of [{}, { tool: "nope" }, { query: "pi nas" }]) {
    const r = await spec.run(spec.schema.parse(args), ctx);
    expect(r.isError).toBe(true);
    expect(r.text).toContain("- search(query, limit?): Search the web.");
    expect(r.text).not.toContain("wipe");
    expect(r.text).not.toContain("Second line");
  }
  expect(calls).toEqual([]);
});

test("a call reaches the tool with its args and the result is cut to the profile's limit", async () => {
  const spec = await mine();
  const r = await spec.run(spec.schema.parse({ tool: "search", args: { query: "q" } }), ctx);
  expect(calls).toEqual([{ name: "search", args: { query: "q" } }]);
  expect(r.text).toContain("30 more characters omitted");
});

test("a denied tool is refused like a missing one", async () => {
  const spec = await mine();
  const r = await spec.run(spec.schema.parse({ tool: "wipe" }), ctx);
  expect(r.isError).toBe(true);
  expect(calls).toEqual([]);
});

test("the approval policy sees the service and tool, by the tool's own policy", async () => {
  const spec = await mine();
  expect(await spec.gate!(spec.schema.parse({ tool: "search", args: { query: "q" } }), { sessionId: "s" })).toMatchObject({ kind: "connection-read", summary: `${ID}.search` });
  await upsertMcpServer(ID, { url: "https://mcp.example.com/mcp", description: "Example search.", defaultPolicy: "ask", tools: { wipe: { policy: "deny" } } });
  expect(await spec.gate!(spec.schema.parse({ tool: "search" }), { sessionId: "s" })).toMatchObject({ kind: "connection-write" });
  expect(await spec.gate!(spec.schema.parse({}), { sessionId: "s" })).toBeNull();
  await upsertMcpServer(ID, { url: "https://mcp.example.com/mcp", description: "Example search.", defaultPolicy: "allow", tools: { wipe: { policy: "deny" } } });
});

test("a disabled service has no tool, and a name that collides with a built-in tool is left out", async () => {
  await upsertMcpServer(ID, { url: "https://mcp.example.com/mcp", enabled: false });
  expect((await connectionTools([])).some((t) => t.name === ID)).toBe(false);
  await upsertMcpServer(ID, { url: "https://mcp.example.com/mcp", enabled: true });
  expect((await connectionTools([ID])).some((t) => t.name === ID)).toBe(false);
});

test("an id becomes a tool name, and one that collides is a visible conflict", () => {
  expect(serviceToolName("My Service.v2")).toBe("my_service_v2");
  expect(serviceToolConflict("bash", [], ["bash"])).toContain("already the name");
  expect(serviceToolConflict("A-b", ["a_b"], [])).toContain("Another connection");
  expect(serviceToolConflict("a_b", ["a_b"], [])).toBeNull();
  expect(serviceToolConflict("!!!", [], [])).toContain("letters or numbers");
});

test("connection_search names a service by its tool name and leaves out one that has no tool", async () => {
  const dashed = "My-Svc-Test";
  await upsertMcpServer(dashed, { url: "https://mcp.example.com/mcp", description: "Dashed." });
  try {
  const search = (await connectionTools(["bash"])).find((t) => t.name === "connection_search")!;
  const text = (await search.run(search.schema.parse({ query: "search" }), ctx)).text ?? "";
  expect(text).toContain("my_svc_test.search");
  expect(text).not.toContain(dashed);
  const skipped = (await (await connectionTools(["bash", "my_svc_test"])).find((t) => t.name === "connection_search")!.run(search.schema.parse({ query: "search" }), ctx)).text ?? "";
  expect(skipped).not.toContain("my_svc_test.");
  } finally {
    await removeMcpServer(dashed);
  }
});
