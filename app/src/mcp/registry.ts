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
import type { ToolTrust } from "@cortex/shared";

export interface McpToolOverride {
  enabled?: boolean;
  trust?: ToolTrust;
}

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
  // Per-tool enable/disable + trust override, keyed by the server's bare tool name (the name
  // listMcpTools() returns and execute() calls — NOT the namePrefix-ed exposed name, which
  // would silently orphan every override the moment prefixToolNames gets flipped). Absent key =
  // no override: tool is enabled, trust falls back to defaultSafe the same as before this existed.
  tools: Record<string, McpToolOverride>;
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
    tools: {},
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
    tools: {},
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
      tools: cfg.tools ?? builtinDefaults?.tools ?? {},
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
    tools?: Record<string, McpToolOverride>;
  }
): Promise<void> {
  // authMode/prefixToolNames/tools default to the server's EXISTING value, not a fixed fallback —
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
        tools: entry.tools ?? existing?.tools ?? {},
      },
    },
  });
}

// Sets (or, with override: null, clears) one tool's enable/trust override. Always reads the
// full existing server entry first and writes it back whole through upsertMcpServer — writing a
// bare `{ mcp_servers: { [id]: { tools: {...} } } }` patch directly would hit
// updateConfigOverride's shallow per-section merge and wipe url/secrets/authMode for this server
// (confirmed against updateConfigOverride's own merge logic — it replaces the whole `[id]` value,
// not a deep merge inside it).
export async function setMcpToolOverride(
  serverId: string,
  toolName: string,
  override: McpToolOverride | null
): Promise<McpServerEntry | null> {
  const existing = (await listMcpServers()).find((s) => s.id === serverId);
  if (!existing) return null;
  const nextTools = { ...existing.tools };
  if (override === null || (override.enabled === undefined && override.trust === undefined)) {
    delete nextTools[toolName];
  } else {
    nextTools[toolName] = override;
  }
  await upsertMcpServer(serverId, { ...existing, tools: nextTools });
  return (await listMcpServers()).find((s) => s.id === serverId) ?? null;
}

// Batch counterpart for "select all"/"deselect all" — sets the SAME enabled value across every
// named tool in one read-modify-write instead of one per tool. Firing N concurrent
// setMcpToolOverride calls for this used to be how the MCP page implemented select-all, and while
// config/load.ts's write serialization now makes that merely slow (not corrupting) rather than
// unsafe, doing N sequential file read-modify-writes for a 43-tool server is still real waste this
// avoids outright.
export async function setAllMcpToolOverrides(
  serverId: string,
  toolNames: string[],
  enabled: boolean
): Promise<McpServerEntry | null> {
  const existing = (await listMcpServers()).find((s) => s.id === serverId);
  if (!existing) return null;
  const nextTools = { ...existing.tools };
  for (const toolName of toolNames) {
    const current = nextTools[toolName];
    nextTools[toolName] = { ...current, enabled };
  }
  await upsertMcpServer(serverId, { ...existing, tools: nextTools });
  return (await listMcpServers()).find((s) => s.id === serverId) ?? null;
}

// Removes any stored tool override whose key no longer matches a tool this server actually
// declares — e.g. the server dropped/renamed a tool upstream. Call ONLY right after a successful
// listMcpTools() for this exact server, never speculatively: an override for a tool that's
// merely unreachable right now (server down, auth expired) must survive that outage, not get
// silently deleted because the connection happened to fail. Refuses to act on an empty
// liveToolNames list too — a server that connects but reports zero tools is far more likely a
// transient/degraded response than "the user's 43 overrides are now all stale," and wiping every
// override on that guess would be destructive for no real benefit.
export async function pruneOrphanedToolOverrides(serverId: string, liveToolNames: string[]): Promise<void> {
  if (liveToolNames.length === 0) return;
  const existing = (await listMcpServers()).find((s) => s.id === serverId);
  if (!existing || Object.keys(existing.tools).length === 0) return;
  const live = new Set(liveToolNames);
  const nextTools = Object.fromEntries(Object.entries(existing.tools).filter(([name]) => live.has(name)));
  if (Object.keys(nextTools).length === Object.keys(existing.tools).length) return; // nothing to prune
  await upsertMcpServer(serverId, { ...existing, tools: nextTools });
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

// Shared by loadServerTools below and routes/mcp.ts's "test connection"/tool-list actions — one
// place that knows how to actually open a connection for each authMode, so those call sites don't
// duplicate (and risk drifting on) the oauth/github-device/headers branching.
export async function connectToMcpServer(entry: McpServerEntry) {
  await assertSafeMcpUrl(entry.url);
  if (entry.authMode === "oauth") {
    // interactive: false — a background tool-load must never kick off a *new* OAuth flow
    // itself, only use/refresh an already-connected one (see oauth.ts).
    return connectMcpServer({ url: entry.url, authProvider: new CortexOAuthClientProvider(entry.id, false) });
  }
  if (entry.authMode === "github-device") {
    // A plain bearer token by this point — connectMcpServer never touches the MCP SDK's
    // auth()/DCR path for this mode, since GitHub's own authorization server doesn't support it.
    const token = await getStoredAccessToken(entry.id);
    if (!token) {
      throw new Error(`MCP server "${entry.id}" is not connected — connect it via device flow from the MCP page.`);
    }
    return connectMcpServer({ url: entry.url, headers: { Authorization: `Bearer ${token}` } });
  }
  return connectMcpServer({ url: entry.url, headers: await headersFor(entry) });
}

// Connects to one enabled server and adapts its tools, tolerating failure —
// one unreachable MCP server must not take down every session's tool list.
async function loadServerTools(entry: McpServerEntry): Promise<ToolDef[]> {
  const client = await connectToMcpServer(entry);
  const tools = await listMcpTools(client);
  // No per-tool readOnlyHint plumbing yet — defaultSafe is the fallback for any tool without its
  // own override below. An MCP call is a real outbound call to a third-party server by
  // definition, so the fallback is "egress" (classified per call), not "sandboxed" — defaultSafe
  // is the explicit opt-out for a server the user has told Cortex is safe to trust unclassified.
  return mcpToolsToToolDefs(client, tools, {
    trust: entry.defaultSafe ? "sandboxed" : "egress",
    namePrefix: entry.prefixToolNames ? entry.id : undefined,
    // Keyed on tools[].name — the server's own bare name, matching how entry.tools is keyed
    // (see McpServerEntry.tools's own comment on why bare, not prefixed).
    perTool: entry.tools,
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
