import type { ToolTrust } from "@cortex/shared";

export const PROVIDER_KINDS = ["openai-compatible", "ollama-native"] as const;
/** Wire protocol used to talk to a provider's base_url (see models/registry.ts's resolveModel). */
export type ProviderKind = (typeof PROVIDER_KINDS)[number];
export const DEFAULT_PROVIDER_KIND: ProviderKind = "openai-compatible";

export interface ProviderConfig {
  base_url: string;
  label?: string;
  /** Vault secret holding this provider's API key. */
  api_key_secret?: string;
  /** Absent means DEFAULT_PROVIDER_KIND. */
  kind?: ProviderKind;
  /** Context window in tokens. Replaces the detected window as the history budget, and ollama-native also sends it as `num_ctx` on every request. */
  context_length?: number;
}

export const MCP_AUTH_MODES = ["headers", "oauth", "github-device"] as const;
export type McpAuthMode = (typeof MCP_AUTH_MODES)[number];

export interface McpToolOverride {
  enabled?: boolean;
  trust?: ToolTrust;
}

export interface McpServerConfig {
  url: string;
  description?: string;
  /** Vault secret names sent as headers at connect time. */
  secrets?: string[];
  /** Per-secret header name; defaults to `Authorization: Bearer <value>`. */
  secretHeaders?: Record<string, string>;
  authMode?: McpAuthMode;
  enabled?: boolean;
  defaultSafe?: boolean;
  prefixToolNames?: boolean;
  /** Keyed by the server's own bare tool name, never the prefixed exposed name. */
  tools?: Record<string, McpToolOverride>;
}

/** [classifier] backs every small auxiliary model call, not only risk classification. */
export interface ClassifierConfig {
  /** A [providers.<id>] key. */
  provider?: string;
  name?: string;
  timeout_s?: number;
}

export interface CortexConfig {
  /** reasoning_effort "" means explicitly cleared: TOML has no null, and "" survives a rewrite. */
  model?: { provider?: string; name?: string; max_tokens?: number; reasoning_effort?: string; timeout_s?: number };
  classifier?: ClassifierConfig;
  /** Where to send a notice when something needs you. Absent means no notices. */
  notifications?: { url?: string; format?: "text" | "json" };
  auth?: { session_ttl_minutes?: number };
  /** Absent means the system prompt omits the identity section. */
  identity?: { name?: string; timezone?: string };
  /** CDP target for real-browser mode. */
  real_browser?: { cdp_host?: string; cdp_port?: number };
  agent?: {
    loop_interval_seconds?: number;
    max_tool_retries?: number;
    max_model_retries?: number;
    max_truncation_retries?: number;
    /** Tool-using turns a run takes without new human input before it stops. Default 100. */
    max_steps?: number;
    /** Largest tool result (characters) replayed into model context. Default 24000. */
    max_tool_result_chars?: number;
    /** When history outgrows the context budget: "always" compacts, "automated" compacts only scheduled/heartbeat runs, "never" fails the run. Default "always". */
    auto_compact?: "never" | "automated" | "always";
    /** Fraction of the context window history may fill before compaction. Default 0.75. */
    compact_at?: number;
    /** Newest history (estimated tokens) a compaction keeps verbatim. Default 20000. */
    compact_keep_recent_tokens?: number;
    /** Whether a text-only stop asks the [classifier] model if the work looks unfinished and continues. Default "always". */
    auto_continue?: "never" | "chat" | "always";
    /** Consecutive auto-continues before a text-only stop is final. Default 2. */
    max_auto_continues?: number;
  };
  /** PORT/HOST env vars win when set. */
  web?: { host?: string; port?: number };
  /** Turns off the scheduler tick and per-session heartbeats. */
  schedule?: { enabled?: boolean };
  /** Boot-time sweep of old sessions; unset or 0 disables it. */
  sessions?: { retention_days?: number };
  providers?: Record<string, ProviderConfig>;
  /** User-added servers; mcp/registry.ts's BUILTIN_SERVERS are always present too. */
  mcp_servers?: Record<string, McpServerConfig>;
  /** oauth_scope defaults to "read:org read:user". */
  github?: { oauth_client_id?: string; oauth_scope?: string };
  /** Unset means the egress proxy uses its built-in default list. */
  sandbox?: { egress_allowlist?: string[] };
}
