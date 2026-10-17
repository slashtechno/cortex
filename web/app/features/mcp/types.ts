import type { Policy } from "../shared/policy.tsx";

export type AuthMode = "headers" | "oauth" | "github-device";

export interface McpServerEntry {
  id: string;
  url: string;
  description?: string;
  secrets?: string[];
  secretHeaders?: Record<string, string>;
  authMode?: AuthMode;
  enabled: boolean;
  /** For tools with no policy of their own. Absent: a tool that declares itself read-only is Allow, any other is Ask. */
  defaultPolicy?: Policy;
  /** Load its tools on demand for every model (true) or all up front (false); absent: on demand for small models when it has many. */
  deferTools?: boolean;
  /** Ships with Cortex: can be turned off but not removed. */
  builtin: boolean;
}

export interface McpToolRow {
  name: string;
  description: string;
  readOnly: boolean;
  /** What applies now. */
  policy: Policy;
  /** The tool's own setting; null follows the service. */
  override: Policy | null;
}

/** Array = loaded, "loading" = first fetch in flight, `{ error }` = the service couldn't be reached. */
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
  onSetToolPolicy: (id: string, toolName: string, policy: Policy | null) => void;
  onSetAllToolPolicies: (id: string, policy: Policy | null) => void;
  onAuthChanged: () => void;
  actions: {
    toggleEnabled: (s: McpServerEntry) => Promise<void>;
    setDefaultPolicy: (s: McpServerEntry, policy: Policy | null) => Promise<void>;
    setDeferTools: (s: McpServerEntry, defer: boolean | null) => Promise<void>;
    setAuthMode: (s: McpServerEntry, mode: "headers" | "oauth") => void;
    addSecretRow: (s: McpServerEntry, header: string, secret: string) => void;
    renameSecretHeader: (s: McpServerEntry, secret: string, header: string) => void;
    removeSecretRow: (s: McpServerEntry, secret: string) => void;
    test: (id: string) => void;
  };
}
