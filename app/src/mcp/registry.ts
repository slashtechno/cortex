// Persisted MCP server configuration — config.toml-backed, same pattern as
// models/registry.ts's providers. Core ships only the client primitive
// (client.ts, toolAdapter.ts); BUILTIN_SERVERS below plus this file is the
// config surface on top of it.
import { loadConfig, updateConfigOverride, deleteConfigOverrideKey } from "../config/load.ts";
import { getVaultSecret } from "../vault/vault.ts";
import { connectMcpServer, listMcpTools } from "./client.ts";
import { CortexOAuthClientProvider, getStoredAccessToken } from "./oauth.ts";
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
  // "github-device": GitHub's device flow (mcp/githubDeviceAuth.ts) — same idea as "oauth"
  // but a poll-based connect instead of a browser redirect; still just a bearer token in the end.
  authMode?: "headers" | "oauth" | "github-device";
  enabled: boolean;
  // Fallback capability for tools this server doesn't declare readOnlyHint for itself —
  // defaults closed (needs approval) unless explicitly marked otherwise.
  defaultSafe: boolean;
  // Ships with Cortex — visible/editable but not deletable from the MCP page (only disable-able).
  // See removeMcpServer().
  builtin: boolean;
  // Exposes this server's tools to the model as `${id}_${toolName}` instead of the server's own
  // bare tool names — opt-in per server, off by default. Guards against two servers exposing
  // the same tool name and silently shadowing one another (assembleTools() does no dedup).
  prefixToolNames: boolean;
}

// Servers every install starts with — no setup required to appear on the MCP page, only to
// actually connect (GitHub: click "Connect" for device flow; Exa: works with no key at all,
// add EXA_API_KEY as a secret for higher rate limits). config.mcp_servers can override any
// field (including disabling one) but can't remove the row — that's the whole point.
const BUILTIN_SERVERS: Record<string, Omit<McpServerEntry, "id" | "builtin">> = {
  github: {
    url: "https://api.githubcopilot.com/mcp/readonly",
    description: "GitHub — issues, PRs, code search (read-only).",
    secrets: [],
    secretHeaders: {},
    authMode: "github-device",
    enabled: true,
    defaultSafe: true,
    // GitHub's tool names (search_issues, get_pull_request, ...) are generic enough to plausibly
    // collide with another server's — on by default, unlike every other server here.
    prefixToolNames: true,
  },
  exa: {
    url: "https://mcp.exa.ai/mcp",
    description: "Exa — web search and content retrieval.",
    secrets: [],
    secretHeaders: { EXA_API_KEY: "x-api-key" },
    authMode: "headers",
    enabled: true,
    defaultSafe: true,
    prefixToolNames: false,
  },
};

export async function listMcpServers(): Promise<McpServerEntry[]> {
  const config = await loadConfig();
  const configured = (config.mcp_servers ?? {}) as Record<string, Partial<McpServerEntry>>;
  const ids = new Set([...Object.keys(BUILTIN_SERVERS), ...Object.keys(configured)]);
  return [...ids].map((id) => {
    const builtinDefaults = BUILTIN_SERVERS[id];
    const cfg = configured[id] ?? {};
    return {
      id,
      url: cfg.url ?? builtinDefaults?.url ?? "",
      description: cfg.description ?? builtinDefaults?.description,
      secrets: cfg.secrets ?? builtinDefaults?.secrets ?? [],
      secretHeaders: cfg.secretHeaders ?? builtinDefaults?.secretHeaders ?? {},
      authMode: cfg.authMode ?? builtinDefaults?.authMode ?? "headers",
      enabled: cfg.enabled ?? builtinDefaults?.enabled ?? true,
      defaultSafe: cfg.defaultSafe ?? builtinDefaults?.defaultSafe ?? false,
      builtin: !!builtinDefaults,
      prefixToolNames: cfg.prefixToolNames ?? builtinDefaults?.prefixToolNames ?? false,
    };
  });
}

export async function upsertMcpServer(
  id: string,
  entry: {
    url: string;
    description?: string;
    secrets?: string[];
    secretHeaders?: Record<string, string>;
    authMode?: "headers" | "oauth" | "github-device";
    enabled?: boolean;
    defaultSafe?: boolean;
    prefixToolNames?: boolean;
  }
): Promise<void> {
  // authMode/prefixToolNames default to the server's EXISTING value, not a fixed fallback —
  // this whole [id] table gets replaced wholesale on update, so an omitted field would
  // otherwise silently reset it (flipping an OAuth-connected server back to header auth, or
  // turning off a builtin's tool-name prefixing) on any edit that doesn't explicitly resend
  // it. enabled/defaultSafe don't need this since their own fixed defaults are conservative.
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
        prefixToolNames: entry.prefixToolNames ?? existing?.prefixToolNames ?? false,
      },
    },
  });
}

// Builtins can be disabled (upsertMcpServer with enabled: false) but never fully removed —
// returns false the same way "not found" does, routes/mcp.ts tells the two apart for its error message.
export async function removeMcpServer(id: string): Promise<boolean> {
  if (id in BUILTIN_SERVERS) return false;
  return deleteConfigOverrideKey("mcp_servers", id);
}

export function isBuiltinMcpServer(id: string): boolean {
  return id in BUILTIN_SERVERS;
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
  let client;
  if (entry.authMode === "oauth") {
    // interactive: false — a background tool-load must never kick off a *new* OAuth flow
    // itself, only use/refresh an already-connected one (see oauth.ts).
    client = await connectMcpServer({ url: entry.url, authProvider: new CortexOAuthClientProvider(entry.id, false) });
  } else if (entry.authMode === "github-device") {
    // A plain bearer token by this point — connectMcpServer never touches the MCP SDK's
    // auth()/DCR path for this mode, since GitHub's own authorization server doesn't support it.
    const token = await getStoredAccessToken(entry.id);
    if (!token) {
      throw new Error(`MCP server "${entry.id}" is not connected — connect it via device flow from the MCP page.`);
    }
    client = await connectMcpServer({ url: entry.url, headers: { Authorization: `Bearer ${token}` } });
  } else {
    client = await connectMcpServer({ url: entry.url, headers: await headersFor(entry) });
  }
  const tools = await listMcpTools(client);
  // No per-tool readOnlyHint plumbing yet — defaultSafe is the whole fallback for now. An MCP
  // call is a real outbound call to a third-party server by definition, so the fallback is
  // "egress" (classified per call), not "sandboxed" — defaultSafe is the explicit opt-out for a
  // server the user has told Cortex is safe to trust unclassified.
  return mcpToolsToToolDefs(client, tools, {
    trust: entry.defaultSafe ? "sandboxed" : "egress",
    namePrefix: entry.prefixToolNames ? entry.id : undefined,
  });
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
