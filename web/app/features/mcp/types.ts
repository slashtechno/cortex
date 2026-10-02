export type AuthMode = "headers" | "oauth" | "github-device";
export type ToolTrust = "sandboxed" | "egress";

export interface McpServerEntry {
  id: string;
  url: string;
  description?: string;
  secrets?: string[];
  secretHeaders?: Record<string, string>;
  authMode?: AuthMode;
  enabled: boolean;
  defaultSafe: boolean;
  /** Ships with Cortex: can be disabled but not removed. */
  builtin: boolean;
  /** Exposes tools as `${id}_${toolName}` so two servers can't shadow each other's tools. */
  prefixToolNames: boolean;
}

/** `trust: null` means no per-tool override, so the server's default applies. */
export interface McpToolRow {
  name: string;
  description: string;
  enabled: boolean;
  trust: ToolTrust | null;
}

/** Array = loaded, "loading" = first fetch in flight, `{ error }` = the server couldn't be reached. */
export type ToolsState = McpToolRow[] | "loading" | { error: string };

export interface McpServerCtx {
  oauthStatus: Record<string, boolean>;
  vaultKeys: string[];
  testResults: Record<string, string>;
  toolLists: Record<string, ToolsState>;
  expandedTools: Set<string>;
  onVaultKeySaved: () => void;
  onRemove: (id: string) => void;
  onToggleToolsPanel: (id: string) => void;
  onToggleToolEnabled: (id: string, toolName: string, enabled: boolean) => void;
  onSetToolTrust: (id: string, toolName: string, trust: ToolTrust | null) => void;
  onSetAllToolsEnabled: (id: string, enabled: boolean) => void;
  onAuthChanged: () => void;
  actions: {
    toggleEnabled: (s: McpServerEntry) => void;
    toggleDefaultSafe: (s: McpServerEntry) => void;
    togglePrefixToolNames: (s: McpServerEntry) => void;
    setAuthMode: (s: McpServerEntry, mode: "headers" | "oauth") => void;
    addSecretRow: (s: McpServerEntry, header: string, secret: string) => void;
    renameSecretHeader: (s: McpServerEntry, secret: string, header: string) => void;
    removeSecretRow: (s: McpServerEntry, secret: string) => void;
    test: (id: string) => void;
  };
}
