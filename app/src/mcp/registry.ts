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
// A chat starts with every service's tools, so a service that does not answer is skipped quickly and not asked again for a while.
const LIST_TIMEOUT_MS = 10_000;
const FAILURE_MEMORY_MS = 30_000;
const failures = new Map<string, { at: number; error: string }>();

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
  failures.delete(id);
}

interface ServerTools {
  server: McpServerEntry;
  tools: McpToolInfo[];
  error?: string;
}

// One unreachable server must not take down the rest.
export async function listAllServerTools(): Promise<ServerTools[]> {
  const servers = (await listMcpServers()).filter((s) => s.enabled && s.url);
  return Promise.all(
    servers.map(async (server) => {
      const failed = failures.get(server.id);
      if (failed && Date.now() - failed.at < FAILURE_MEMORY_MS) return { server, tools: [], error: failed.error };
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("did not answer in time")), LIST_TIMEOUT_MS)));
        const tools = await Promise.race([listServerTools(server), late]);
        failures.delete(server.id);
        return { server, tools };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        failures.set(server.id, { at: Date.now(), error });
        return { server, tools: [], error };
      } finally {
        clearTimeout(timer);
      }
    })
  );
}

// A tool's own setting wins, then its server's default, then what the tool declares about itself.
export function resolvePolicy(server: McpServerEntry, tool: McpToolInfo): ConnectionPolicy {
  return server.tools[tool.name]?.policy ?? server.defaultPolicy ?? (tool.readOnly ? "allow" : "ask");
}

export async function callServerTool(serverId: string, toolName: string, args: unknown): Promise<unknown> {
  const server = await getMcpServer(serverId);
  if (!server || !server.enabled) throw new Error(`No connection named "${serverId}" is turned on.`);
  return withMcpClient(server, (client) => callMcpTool(client, toolName, args));
}
