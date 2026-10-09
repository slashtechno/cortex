// Lists enabled MCP servers' tools for the connection tools. Server config is in servers.ts, connecting in
// connect.ts; both are re-exported here for callers.
import { callMcpTool, listMcpTools, type McpToolInfo } from "./client.ts";
import { withMcpClient } from "./connect.ts";
import { getMcpServer, listMcpServers, type McpServerEntry } from "./servers.ts";
import type { ConnectionPolicy } from "../config/types.ts";

export * from "./servers.ts";
export * from "./connect.ts";

const LISTING_TTL_MS = 5 * 60 * 1000;
const listings = new Map<string, { at: number; tools: McpToolInfo[] }>();

// Tools connect per call rather than holding a client open, so nothing leaks and a server-side
// session expiry cannot break a long run.
export async function listServerTools(entry: McpServerEntry, fresh = false): Promise<McpToolInfo[]> {
  const cached = listings.get(entry.id);
  if (!fresh && cached && Date.now() - cached.at < LISTING_TTL_MS) return cached.tools;
  const tools = await withMcpClient(entry, listMcpTools);
  listings.set(entry.id, { at: Date.now(), tools });
  return tools;
}

export function forgetServerListing(id: string): void {
  listings.delete(id);
}

export interface ServerTools {
  server: McpServerEntry;
  tools: McpToolInfo[];
  error?: string;
}

// One unreachable server must not take down the rest.
export async function listAllServerTools(): Promise<ServerTools[]> {
  const servers = (await listMcpServers()).filter((s) => s.enabled && s.url);
  return Promise.all(
    servers.map(async (server) => {
      try {
        return { server, tools: await listServerTools(server) };
      } catch (err) {
        return { server, tools: [], error: err instanceof Error ? err.message : String(err) };
      }
    })
  );
}

// A tool's own setting wins, then its server's default, then what the tool declares about itself.
export function resolvePolicy(server: McpServerEntry, tool: McpToolInfo): ConnectionPolicy {
  return server.tools[tool.name]?.policy ?? server.defaultPolicy ?? (tool.readOnly ? "auto" : "ask");
}

export async function callServerTool(serverId: string, toolName: string, args: unknown): Promise<unknown> {
  const server = await getMcpServer(serverId);
  if (!server || !server.enabled) throw new Error(`No connection named "${serverId}" is turned on.`);
  return withMcpClient(server, (client) => callMcpTool(client, toolName, args));
}
