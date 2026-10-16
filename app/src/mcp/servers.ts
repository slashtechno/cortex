// Persisted MCP server configuration (config.toml [mcp_servers]), plus the built-in servers every
// install starts with. Connecting lives in connect.ts; tool loading in registry.ts.
import { loadConfig, updateConfigOverride, deleteConfigOverrideKey } from "../config/load.ts";
import type { ConnectionPolicy, McpServerConfig, McpToolOverride } from "../config/types.ts";

export type { McpToolOverride } from "../config/types.ts";

// A configured server with every field resolved against the built-in defaults.
export interface McpServerEntry extends Required<Omit<McpServerConfig, "description" | "defaultPolicy" | "deferTools">> {
  defaultPolicy?: ConnectionPolicy;
  deferTools?: boolean;
  id: string;
  description?: string;
  /** Ships with Cortex: can be disabled but not deleted. */
  builtin: boolean;
}

// null clears a setting: defaultPolicy so tools follow what they declare about themselves again, deferTools so the tool count decides.
type McpServerInput = Pick<McpServerConfig, "url"> &
  Partial<Omit<McpServerConfig, "url" | "defaultPolicy" | "deferTools">> & { defaultPolicy?: ConnectionPolicy | null; deferTools?: boolean | null };

// Added to the MCP page without setup. config.mcp_servers can override any field, including
// disabling one, but cannot remove the row.
const BUILTIN_SERVERS: Record<string, Omit<McpServerEntry, "id" | "builtin">> = {
  github: {
    url: "https://api.githubcopilot.com/mcp/readonly",
    description: "GitHub — issues, PRs, code search (read-only).",
    secrets: [],
    secretHeaders: {},
    authMode: "github-device",
    enabled: true,
    defaultPolicy: "allow",
    tools: {},
  },
  exa: {
    url: "https://mcp.exa.ai/mcp",
    description: "Exa — web search and content retrieval.",
    secrets: [],
    secretHeaders: { EXA_API_KEY: "x-api-key" },
    authMode: "headers",
    enabled: true,
    defaultPolicy: "allow",
    tools: {},
  },
};

export async function listMcpServers(): Promise<McpServerEntry[]> {
  const config = await loadConfig();
  const configured = config.mcp_servers ?? {};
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
      defaultPolicy: cfg.defaultPolicy ?? builtinDefaults?.defaultPolicy,
      deferTools: cfg.deferTools ?? builtinDefaults?.deferTools,
      builtin: !!builtinDefaults,
      tools: cfg.tools ?? builtinDefaults?.tools ?? {},
    };
  });
}

/** How a service is named to the model: its id, with what it does when known, so `exa` reads as web search. */
export const serviceLabel = (s: Pick<McpServerEntry, "id" | "description">) => (s.description ? `${s.id} (${s.description})` : s.id);

export async function getMcpServer(id: string): Promise<McpServerEntry | undefined> {
  return (await listMcpServers()).find((s) => s.id === id);
}

// An omitted field keeps the saved value, null clears it.
const kept = <K extends string, V>(next: V | null | undefined, saved: V | undefined, key: K) => {
  const v = next === null ? undefined : (next ?? saved);
  return v === undefined ? {} : ({ [key]: v } as Record<K, V>);
};

// updateConfigOverride replaces the whole [id] table, so a field the caller omits keeps the
// server's existing value; resetting it would flip an OAuth server back to header auth or
// re-enable a disabled one on any edit that does not resend it.
export async function upsertMcpServer(id: string, entry: McpServerInput): Promise<void> {
  const existing = await getMcpServer(id);
  await updateConfigOverride({
    mcp_servers: {
      [id]: {
        url: entry.url,
        description: entry.description,
        secrets: entry.secrets ?? [],
        secretHeaders: entry.secretHeaders ?? {},
        authMode: entry.authMode ?? existing?.authMode ?? "headers",
        enabled: entry.enabled ?? existing?.enabled ?? true,
        ...kept(entry.defaultPolicy, existing?.defaultPolicy, "defaultPolicy"),
        ...kept(entry.deferTools, existing?.deferTools, "deferTools"),
        tools: entry.tools ?? existing?.tools ?? {},
      },
    },
  });
}

// Sets one tool's override, or clears it with `null`. Writes the whole entry back through
// upsertMcpServer, since a bare `tools` patch would wipe the server's url and secrets.
export async function setMcpToolOverride(
  serverId: string,
  toolName: string,
  override: McpToolOverride | null
): Promise<McpServerEntry | null> {
  const existing = await getMcpServer(serverId);
  if (!existing) return null;
  const nextTools = { ...existing.tools };
  if (override === null || override.policy === undefined) {
    delete nextTools[toolName];
  } else {
    nextTools[toolName] = override;
  }
  await upsertMcpServer(serverId, { ...existing, tools: nextTools });
  return (await getMcpServer(serverId)) ?? null;
}

// Sets the same policy on every named tool in one write; null clears their own setting.
export async function setAllMcpToolPolicies(
  serverId: string,
  toolNames: string[],
  policy: ConnectionPolicy | null
): Promise<McpServerEntry | null> {
  const existing = await getMcpServer(serverId);
  if (!existing) return null;
  const nextTools = { ...existing.tools };
  for (const toolName of toolNames) {
    if (policy) nextTools[toolName] = { policy };
    else delete nextTools[toolName];
  }
  await upsertMcpServer(serverId, { ...existing, tools: nextTools });
  return (await getMcpServer(serverId)) ?? null;
}

// Drops overrides for tools the server no longer declares. Call only right after a successful
// tool listing for this server: an override for a tool that is merely unreachable must survive
// an outage. An empty list is ignored, since zero tools is more likely a degraded response than
// every override going stale.
export async function pruneOrphanedToolOverrides(serverId: string, liveToolNames: string[]): Promise<void> {
  if (liveToolNames.length === 0) return;
  const existing = await getMcpServer(serverId);
  if (!existing || Object.keys(existing.tools).length === 0) return;
  const live = new Set(liveToolNames);
  // An entry with no policy is a leftover of an older config shape.
  const nextTools = Object.fromEntries(Object.entries(existing.tools).filter(([name, o]) => live.has(name) && o.policy));
  if (Object.keys(nextTools).length === Object.keys(existing.tools).length) return;
  await upsertMcpServer(serverId, { ...existing, tools: nextTools });
}

// The policy "auto" was renamed "allow"; rewrites saved values once at startup and can be deleted after.
export async function renameLegacyAutoPolicy(): Promise<void> {
  const legacy = (p: string | undefined) => p === "auto";
  const fix = (p: ConnectionPolicy | undefined) => (legacy(p) ? "allow" : p);
  for (const s of await listMcpServers()) {
    if (!legacy(s.defaultPolicy) && !Object.values(s.tools).some((o) => legacy(o.policy))) continue;
    const tools = Object.fromEntries(Object.entries(s.tools).map(([name, o]) => [name, { ...o, policy: fix(o.policy) }]));
    await upsertMcpServer(s.id, { ...s, defaultPolicy: fix(s.defaultPolicy), tools });
  }
}

// Returns false for a builtin the same way it does for an unknown id; routes/mcp.ts tells them apart.
export async function removeMcpServer(id: string): Promise<boolean> {
  if (id in BUILTIN_SERVERS) return false;
  return deleteConfigOverrideKey("mcp_servers", id);
}

export function isBuiltinMcpServer(id: string): boolean {
  return id in BUILTIN_SERVERS;
}
