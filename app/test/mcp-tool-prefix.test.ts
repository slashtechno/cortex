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
