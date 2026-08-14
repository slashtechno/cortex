// Persisted MCP server configuration — config.toml-backed, same pattern as
// models/registry.ts's providers (see config/load.ts's updateConfigOverride).
// Core ships only the client primitive (client.ts, toolAdapter.ts); this is
// the config surface that lets a user point it at a server without editing
// data/config.toml by hand.
import { loadConfig, updateConfigOverride, deleteConfigOverrideKey } from "../config/load.ts";
import { getVaultSecret } from "../vault/vault.ts";
import { connectMcpServer, listMcpTools } from "./client.ts";
import { mcpToolsToToolDefs } from "./toolAdapter.ts";
import { assertSafeMcpUrl } from "./urlSafety.ts";
import type { ToolDef } from "../run/loop.ts";

export interface McpServerEntry {
  id: string;
  url: string;
  description?: string;
  // Vault secret names whose values become Authorization/`X-<NAME>` headers
  // at connect time — never stored, never sent to the UI.
  secrets?: string[];
  enabled: boolean;
  // Fallback capability for tools this server doesn't declare readOnlyHint
  // for itself. false (needs approval) unless explicitly marked otherwise —
  // see routes/mcp.ts's docstring on why this defaults closed.
  defaultSafe: boolean;
}

export async function listMcpServers(): Promise<McpServerEntry[]> {
  const config = await loadConfig();
  const servers = (config.mcp_servers ?? {}) as Record<string, Partial<McpServerEntry>>;
  return Object.entries(servers).map(([id, cfg]) => ({
    id,
    url: cfg.url ?? "",
    description: cfg.description,
    secrets: cfg.secrets ?? [],
    enabled: cfg.enabled !== false,
    defaultSafe: cfg.defaultSafe === true,
  }));
}

export async function upsertMcpServer(
  id: string,
  entry: { url: string; description?: string; secrets?: string[]; enabled?: boolean; defaultSafe?: boolean }
): Promise<void> {
  await updateConfigOverride({
    mcp_servers: {
      [id]: {
        url: entry.url,
        description: entry.description,
        secrets: entry.secrets ?? [],
        enabled: entry.enabled ?? true,
        defaultSafe: entry.defaultSafe ?? false,
      },
    },
  });
}

export async function removeMcpServer(id: string): Promise<boolean> {
  return deleteConfigOverrideKey("mcp_servers", id);
}

// Resolves each declared secret name to a header. Convention: the secret
// named "X" becomes header "Authorization: Bearer <value>" if named exactly
// "AUTHORIZATION" or ending in "_TOKEN"/"_KEY", else "X-<NAME>: <value>" —
// good enough for the common bearer-token case without inventing per-server
// config just for header naming.
async function resolveHeaders(secretNames: string[]): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  for (const name of secretNames) {
    const value = await getVaultSecret(name);
    if (!value) continue;
    if (/_TOKEN$|_KEY$|^AUTHORIZATION$/i.test(name)) {
      headers.Authorization = `Bearer ${value}`;
    } else {
      headers[`X-${name.replace(/_/g, "-")}`] = value;
    }
  }
  return headers;
}

// Connects to one enabled server and adapts its tools, tolerating failure —
// one unreachable MCP server must not take down every session's tool list.
async function loadServerTools(entry: McpServerEntry): Promise<ToolDef[]> {
  await assertSafeMcpUrl(entry.url);
  const headers = await resolveHeaders(entry.secrets ?? []);
  const client = await connectMcpServer({ url: entry.url, headers: Object.keys(headers).length ? headers : undefined });
  const tools = await listMcpTools(client);
  // No per-tool readOnlyHint plumbing yet (MCP SDK's tool objects don't
  // surface it uniformly across servers) — defaultSafe is the whole
  // fallback for now, not a per-tool override on top of it.
  return mcpToolsToToolDefs(client, tools, { capability: entry.defaultSafe ? null : `mcp:${entry.id}` });
}

export interface McpToolLoadResult {
  serverId: string;
  tools: ToolDef[];
  error?: string;
}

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
