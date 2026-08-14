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
  // Vault secret names whose values are sent as headers at connect time —
  // never stored, never sent to the UI.
  secrets?: string[];
  // Per-secret header name override, keyed by secret name. A secret with no
  // entry here defaults to `Authorization: Bearer <value>` — the MCP
  // authorization spec's actual convention (OAuth 2.1 bearer tokens), and
  // what most real servers (Notion, etc.) expect. Only set this for the
  // minority that want something else (Exa wants `x-api-key`, for example)
  // — the human configuring the server is the one who knows, this is never
  // guessed from the secret's name.
  secretHeaders?: Record<string, string>;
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
    secretHeaders: cfg.secretHeaders ?? {},
    enabled: cfg.enabled !== false,
    defaultSafe: cfg.defaultSafe === true,
  }));
}

export async function upsertMcpServer(
  id: string,
  entry: {
    url: string;
    description?: string;
    secrets?: string[];
    secretHeaders?: Record<string, string>;
    enabled?: boolean;
    defaultSafe?: boolean;
  }
): Promise<void> {
  await updateConfigOverride({
    mcp_servers: {
      [id]: {
        url: entry.url,
        description: entry.description,
        secrets: entry.secrets ?? [],
        secretHeaders: entry.secretHeaders ?? {},
        enabled: entry.enabled ?? true,
        defaultSafe: entry.defaultSafe ?? false,
      },
    },
  });
}

export async function removeMcpServer(id: string): Promise<boolean> {
  return deleteConfigOverrideKey("mcp_servers", id);
}

// Resolves each declared secret name to a header — defaults to
// `Authorization: Bearer <value>` (see McpServerEntry.secretHeaders), an
// explicit override wins when set. Exported so routes/mcp.ts's "test
// connection" action resolves headers exactly the same way a real run
// would.
//
// Throws on collision (two secrets resolving to the same header) rather
// than letting one silently overwrite the other — a server declared with
// two un-overridden secrets would otherwise send only the second one's
// value with no error, which is a miserable thing to debug against a
// remote server that just returns 401.
export async function resolveHeaders(
  secretNames: string[],
  secretHeaders?: Record<string, string>
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const sourceByHeader: Record<string, string> = {};
  for (const name of secretNames) {
    const value = await getVaultSecret(name);
    if (!value) continue;
    const headerName = secretHeaders?.[name] ?? "Authorization";
    const existingSource = sourceByHeader[headerName];
    if (existingSource) {
      throw new Error(
        `MCP secrets "${existingSource}" and "${name}" both resolve to the "${headerName}" header — give one of them a different header override.`
      );
    }
    sourceByHeader[headerName] = name;
    headers[headerName] = headerName === "Authorization" ? `Bearer ${value}` : value;
  }
  return headers;
}

// Connects to one enabled server and adapts its tools, tolerating failure —
// one unreachable MCP server must not take down every session's tool list.
async function loadServerTools(entry: McpServerEntry): Promise<ToolDef[]> {
  await assertSafeMcpUrl(entry.url);
  const headers = await resolveHeaders(entry.secrets ?? [], entry.secretHeaders);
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
