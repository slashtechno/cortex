
import { PROVIDER_KINDS, type ProviderKind } from "@cortex/shared";

export type { ProviderKind };
export const DEFAULT_PROVIDER_KIND: ProviderKind = "openai-compatible";

/** The provider's kind, defaulted. config.toml is not schema-checked, so a kind this version does not know (an old name) fails here, visibly, instead of being treated as OpenAI-compatible. */
export function providerKind(providerId: string, conf: { kind?: string } | undefined): ProviderKind {
  const kind = conf?.kind ?? DEFAULT_PROVIDER_KIND;
  if (!(PROVIDER_KINDS as readonly string[]).includes(kind)) throw new Error(`Provider "${providerId}" has kind "${kind}", which is not one of: ${PROVIDER_KINDS.join(", ")}. Fix it in Settings or config.toml.`);
  return kind as ProviderKind;
}

export interface ProviderConfig {
  base_url: string;
  label?: string;
  /** Vault secret holding this provider's API key. */
  api_key_secret?: string;
  /** Absent means DEFAULT_PROVIDER_KIND. */
  kind?: ProviderKind;
  /** Context window in tokens. Replaces the detected window as the history budget (sent as `num_ctx` for `ollama-local`). */
  context_length?: number;
  /** Profile name per model id (see shared/profiles.ts). A model not listed is detected from its size. */
  model_profiles?: Record<string, string>;
}

const MCP_AUTH_MODES = ["headers", "oauth", "github-device"] as const;
type McpAuthMode = (typeof MCP_AUTH_MODES)[number];

/** allow runs without asking, ask follows the chat's approval mode, deny turns the tool off. */
export type ConnectionPolicy = "allow" | "ask" | "deny";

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
  /** Policy for tools with no entry of their own. Absent: a tool that declares itself read-only is allow, anything else ask. */
  defaultPolicy?: ConnectionPolicy;
  /** Load the service's tools on demand for every model (true) or offer them all up front (false). Absent: on demand for small models above DEFER_TOOLS_ABOVE tools. */
  deferTools?: boolean;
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
  /** A configured Ollama provider (local or cloud) that hosts the model. When set, `url` is ignored. */
  provider?: string;
  /** Ollama server for when no provider is named; the model must be pulled there. */
  url?: string;
  model?: string;
  timeout_s?: number;
  /** Longest call text sent to the model. */
  max_chars?: number;
  /** Per question, 0 to 1: asking starts above it. Keys: destructive, exfiltration, spend, irreversible_external. */
  thresholds?: Record<string, number>;
}
