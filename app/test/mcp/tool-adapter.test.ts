// Unit test (no network) for toolAdapter.ts's namePrefix option — see
// mcp-github-device.test.ts for the full "prefixToolNames" config/registry story.
import { expect, test } from "bun:test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

const { mcpToolsToToolDefs } = await import("../src/mcp/toolAdapter.ts");

const FAKE_TOOLS = [{ name: "search_issues", description: "Search issues", inputSchema: { type: "object" } }];

test("no namePrefix: tool name passes through unchanged", () => {
  const [tool] = mcpToolsToToolDefs({} as Client, FAKE_TOOLS);
  expect(tool!.name).toBe("search_issues");
});

test("namePrefix: exposed name is prefixed, but the underlying MCP call still uses the real name", async () => {
  let calledWith: string | undefined;
  const fakeClient = {
    callTool: async ({ name }: { name: string }) => {
      calledWith = name;
      return { content: [], isError: false };
    },
  } as unknown as Client;

  const [tool] = mcpToolsToToolDefs(fakeClient, FAKE_TOOLS, { namePrefix: "github" });
  expect(tool!.name).toBe("github_search_issues");

  await tool!.execute({});
  expect(calledWith).toBe("search_issues");
});

test("perTool: a disabled tool is filtered out entirely, keyed on the server's bare name", () => {
  const tools = mcpToolsToToolDefs({} as Client, FAKE_TOOLS, { perTool: { search_issues: { enabled: false } } });
  expect(tools).toEqual([]);
});

test("perTool: an enabled: false override still applies under a namePrefix — keyed on the bare name, not the exposed one", () => {
  // The whole reason perTool is keyed on t.name (bare) rather than the exposed name: an override
  // stored under "search_issues" must still match this tool even when namePrefix turns its
  // exposed name into "github_search_issues" — matching on the exposed name here would silently
  // stop working the moment prefixToolNames flips on.
  const tools = mcpToolsToToolDefs({} as Client, FAKE_TOOLS, {
    namePrefix: "github",
    perTool: { search_issues: { enabled: false } },
  });
  expect(tools).toEqual([]);
});

test("perTool: a trust override wins over the server-level default", () => {
  const [tool] = mcpToolsToToolDefs({} as Client, FAKE_TOOLS, {
    trust: "egress",
    perTool: { search_issues: { trust: "sandboxed" } },
  });
  expect(tool!.trust).toBe("sandboxed");
});

test("perTool: no override for this tool falls back to the server-level trust unchanged", () => {
  const [tool] = mcpToolsToToolDefs({} as Client, FAKE_TOOLS, {
    trust: "sandboxed",
    perTool: { some_other_tool: { trust: "egress" } },
  });
  expect(tool!.trust).toBe("sandboxed");
});
