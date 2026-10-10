
const PROVIDER_KINDS = ["openai-compatible", "ollama-native"] as const;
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

const MCP_AUTH_MODES = ["headers", "oauth", "github-device"] as const;
type McpAuthMode = (typeof MCP_AUTH_MODES)[number];

/** auto runs without asking, ask follows the chat's approval mode, deny turns the tool off. */
export type ConnectionPolicy = "auto" | "ask" | "deny";

export interface McpToolOverride {
  policy?: ConnectionPolicy;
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
  /** Policy for tools with no entry of their own. Absent: a tool that declares itself read-only is auto, anything else ask. */
  defaultPolicy?: ConnectionPolicy;
  /** Keyed by the server's tool name. */
  tools?: Record<string, McpToolOverride>;
}

export interface CortexConfig {
  /** reasoning_effort "" means explicitly cleared: TOML has no null, and "" survives a rewrite. */
  model?: { provider?: string; name?: string; max_tokens?: number; reasoning_effort?: string; timeout_s?: number };
  review?: ReviewConfig;
  /** default_mode applies to new chats; a chat keeps the mode it was given. */
  approval?: { default_mode?: "strict" | "auto" };
  /** Where to send a notice when something needs you. Absent means no notices. */
  notifications?: { url?: string; format?: "text" | "json" };
  auth?: { session_ttl_minutes?: number };
  /** Absent means the system prompt omits the identity section. */
  identity?: { name?: string; timezone?: string };
  /** CDP target for real-browser mode. */
  real_browser?: { cdp_host?: string; cdp_port?: number };
  agent?: {
    /** Whether over-budget history is summarized and the run continues. false fails the run. Default true. */
    auto_compact?: boolean | "never" | "automated" | "always";
    /** Retries of a failed model request before the run fails. Default 3. */
    max_model_retries?: number;
  };
  /** PORT/HOST env vars win when set. */
  web?: { host?: string; port?: number };
  /** Turns off the scheduler tick and per-session heartbeats. */
  schedule?: { enabled?: boolean };
  /** host is the MagicDNS name of the Tailscale apps node; apps open at https://<host>:<port>. */
  apps?: { host?: string };
  /** cross_session: false removes search_chats. Default true. */
  sessions?: { cross_session?: boolean };
  providers?: Record<string, ProviderConfig>;
  /** User-added servers; mcp/registry.ts's BUILTIN_SERVERS are always present too. */
  mcp_servers?: Record<string, McpServerConfig>;
  /** oauth_scope defaults to "read:org read:user". */
  github?: { oauth_client_id?: string; oauth_scope?: string };
}

/** [review] is the decision model behind auto approval mode (Ollama System One). */
export interface ReviewConfig {
  /** Ollama server; the model must be pulled there. */
  url?: string;
  model?: string;
  timeout_s?: number;
  /** Longest call text sent to the model. */
  max_chars?: number;
  /** Per question, 0 to 1: asking starts above it. Keys: destructive, exfiltration, spend, irreversible_external. */
  thresholds?: Record<string, number>;
}
