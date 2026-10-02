// Live: connects to a real, free, no-auth MCP server (Exa) and drives a
// real model through calling it — the MCP client primitive end to end.
// Shared DB/auth/vault fixture (see app/test/setup.ts).
import { expect, test } from "bun:test";

const { connectMcpServer, listMcpTools } = await import("../src/mcp/client.ts");
const { mcpToolsToToolDefs } = await import("../src/mcp/toolAdapter.ts");
const { createSession } = await import("../src/db/sessions.ts");
const { appendEvent, getSnapshot } = await import("../src/db/events.ts");
const { startRun } = await import("../src/run/startRun.ts");

const LIVE_TIMEOUT = 30_000;

test(
  "connect to a real MCP server, adapt its tools, call one directly (no model)",
  async () => {
    const client = await connectMcpServer({ url: "https://mcp.exa.ai/mcp?tools=web_search_exa" });
    const mcpTools = await listMcpTools(client);
    expect(mcpTools.length).toBeGreaterThan(0);

    const toolDefs = mcpToolsToToolDefs(client, mcpTools);
    expect(toolDefs.length).toBe(mcpTools.length);

    const directResult = await toolDefs[0]!.execute({ query: "current weather in San Francisco" });
    expect(directResult).toBeTruthy();
  },
  LIVE_TIMEOUT
);

test(
  "a real model decides to call a real MCP tool through the run loop",
  async () => {
    const client = await connectMcpServer({ url: "https://mcp.exa.ai/mcp?tools=web_search_exa" });
    const toolDefs = mcpToolsToToolDefs(client, await listMcpTools(client));

    const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
    appendEvent(session.id, {
      type: "user.message",
      text: "Use web_search_exa to search for 'Bun JavaScript runtime' and summarize the first result in one sentence.",
    });
    await startRun(session.id, { tools: toolDefs });

    const events = getSnapshot(session.id);
    const toolCalls = events.filter((e) => e.payload.type === "tool.call");
    expect(toolCalls.length).toBeGreaterThan(0);
  },
  LIVE_TIMEOUT
);
