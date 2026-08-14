// Persisted MCP server configuration — config.toml-backed, same pattern as
// models/registry.ts's providers. Core ships only the client primitive
// (client.ts, toolAdapter.ts); this is the config surface on top of it.
import { loadConfig, updateConfigOverride, deleteConfigOverrideKey } from "../config/load.ts";
import { getVaultSecret } from "../vault/vault.ts";
import { connectMcpServer, listMcpTools } from "./client.ts";
import { CortexOAuthClientProvider } from "./oauth.ts";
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
  // Per-secret header name override. Defaults to `Authorization: Bearer <value>` — set only
  // for servers that want something else (e.g. Exa wants `x-api-key`).
  secretHeaders?: Record<string, string>;
  // "headers" (default): static Vault secrets sent as headers, resolved by resolveHeaders()
  // below. "oauth": OAuth 2.1 authorization code + PKCE (mcp/oauth.ts) — secrets/secretHeaders
  // are ignored for connecting when this is set, since the access token IS the auth.
  authMode?: "headers" | "oauth";
  enabled: boolean;
  // Fallback capability for tools this server doesn't declare readOnlyHint for itself —
  // defaults closed (needs approval) unless explicitly marked otherwise.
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
    authMode: cfg.authMode === "oauth" ? "oauth" : "headers",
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
    authMode?: "headers" | "oauth";
    enabled?: boolean;
    defaultSafe?: boolean;
  }
): Promise<void> {
  // authMode defaults to the server's EXISTING value, not "headers" — this whole [id] table
  // gets replaced wholesale on update, so an omitted authMode would otherwise silently flip
  // an OAuth-connected server back to header auth, leaving its token blob unused in Vault
  // with the server just failing to authenticate. enabled/defaultSafe don't need this since
  // their own defaults are already safe/conservative.
  const existing = (await listMcpServers()).find((s) => s.id === id);
  await updateConfigOverride({
    mcp_servers: {
      [id]: {
        url: entry.url,
        description: entry.description,
        secrets: entry.secrets ?? [],
        secretHeaders: entry.secretHeaders ?? {},
        authMode: entry.authMode ?? existing?.authMode ?? "headers",
        enabled: entry.enabled ?? true,
        defaultSafe: entry.defaultSafe ?? false,
      },
    },
  });
}

export async function removeMcpServer(id: string): Promise<boolean> {
  return deleteConfigOverrideKey("mcp_servers", id);
}

// Exported so routes/mcp.ts's "test connection" action resolves headers exactly the same way
// a real run would. Throws on collision rather than letting one secret silently overwrite
// another's header — otherwise a 401 with no explanation.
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

async function headersFor(entry: McpServerEntry): Promise<Record<string, string> | undefined> {
  const headers = await resolveHeaders(entry.secrets ?? [], entry.secretHeaders);
  return Object.keys(headers).length ? headers : undefined;
}

// Connects to one enabled server and adapts its tools, tolerating failure —
// one unreachable MCP server must not take down every session's tool list.
async function loadServerTools(entry: McpServerEntry): Promise<ToolDef[]> {
  await assertSafeMcpUrl(entry.url);
  // interactive: false — a background tool-load must never kick off a *new* OAuth flow
  // itself, only use/refresh an already-connected one (see oauth.ts).
  const client =
    entry.authMode === "oauth"
      ? await connectMcpServer({ url: entry.url, authProvider: new CortexOAuthClientProvider(entry.id, false) })
      : await connectMcpServer({
          url: entry.url,
          headers: await headersFor(entry),
        });
  const tools = await listMcpTools(client);
  // No per-tool readOnlyHint plumbing yet — defaultSafe is the whole fallback for now.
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
