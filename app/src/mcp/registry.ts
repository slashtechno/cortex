// Loads enabled MCP servers' tools as ToolDefs. Server config is in servers.ts, connecting in
// connect.ts; both are re-exported here for callers.
import type { ToolDef } from "../run/toolDef.ts";
import { callMcpTool, listMcpTools } from "./client.ts";
import { withMcpClient } from "./connect.ts";
import { listMcpServers, type McpServerEntry } from "./servers.ts";
import { mcpToolsToToolDefs } from "./toolAdapter.ts";

export * from "./servers.ts";
export * from "./connect.ts";

// Tools connect per call rather than holding a client open, so nothing leaks and a server-side
// session expiry cannot break a long run.
async function loadServerTools(entry: McpServerEntry): Promise<ToolDef[]> {
  const tools = await withMcpClient(entry, listMcpTools);
  return mcpToolsToToolDefs((name, args) => withMcpClient(entry, (client) => callMcpTool(client, name, args)), tools, {
    // Egress (classified per call) unless the user marked the server safe.
    trust: entry.defaultSafe ? "sandboxed" : "egress",
    namePrefix: entry.prefixToolNames ? entry.id : undefined,
    perTool: entry.tools,
  });
}

export interface McpToolLoadResult {
  serverId: string;
  tools: ToolDef[];
  error?: string;
}

// One unreachable server must not take down every session's tool list.
export async function loadAllMcpTools(): Promise<McpToolLoadResult[]> {
  const servers = (await listMcpServers()).filter((s) => s.enabled && s.url);
  return Promise.all(
    servers.map(async (s) => {
      try {
        return { serverId: s.id, tools: await loadServerTools(s) };
      } catch (err) {
        return { serverId: s.id, tools: [], error: err instanceof Error ? err.message : String(err) };
      }
    })
  );
}
