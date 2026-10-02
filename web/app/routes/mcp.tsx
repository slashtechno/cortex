import { useState } from "react";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { Notice } from "../components/Notice.tsx";
import { useVaultKeys } from "../lib/useVaultKeys.ts";
import { ListSkeleton } from "../components/ListSkeleton.tsx";
import { AddServerForm } from "../features/mcp/AddServerForm.tsx";
import { McpServerTable } from "../features/mcp/McpServerTable.tsx";
import { useMcpServers } from "../features/mcp/useMcpServers.ts";
import { useMcpTools } from "../features/mcp/useMcpTools.ts";
import type { McpServerCtx } from "../features/mcp/types.ts";

export default function Mcp() {
  const mcp = useMcpServers();
  const vault = useVaultKeys();
  const tools = useMcpTools(mcp.servers, mcp.oauthStatus, mcp.setError);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);

  const ctx: McpServerCtx = {
    oauthStatus: mcp.oauthStatus,
    vaultKeys: vault.keys,
    testResults: mcp.testResults,
    toolLists: tools.toolLists,
    expandedTools: tools.expanded,
    actions: mcp.actions,
    onVaultKeySaved: vault.refresh,
    onRemove: setRemoveTarget,
    onToggleToolsPanel: tools.togglePanel,
    onToggleToolEnabled: (id, toolName, enabled) => tools.setToolOverride(id, toolName, { enabled }),
    onSetToolTrust: (id, toolName, trust) => tools.setToolOverride(id, toolName, { trust }),
    onSetAllToolsEnabled: tools.setAllToolsEnabled,
    onAuthChanged: mcp.refreshOauthStatus,
  };

  return (
    <PageShell wide>
      <PageTitle>MCP Servers</PageTitle>
      <p className="mb-6 text-sm text-muted-foreground">
        HTTP/remote only. A server added here reaches the agent on the next message, no restart.
        Tools from a server marked safe run without approval, so mark only a server you trust
        completely.
      </p>

      {mcp.callbackNotice && (
        <Notice variant={mcp.callbackNotice.ok ? "success" : "error"} className="mb-4 text-sm">
          {mcp.callbackNotice.text}
        </Notice>
      )}
      <Notice className="mb-3 text-sm">{mcp.error}</Notice>

      {mcp.servers === null ? <ListSkeleton /> : <McpServerTable servers={mcp.servers} ctx={ctx} />}

      <AddServerForm onAdd={mcp.addServer} />

      <ConfirmDialog
        open={removeTarget !== null}
        title="Remove MCP server"
        description={`Remove "${removeTarget}"? The agent loses access to its tools immediately.`}
        confirmLabel="Remove"
        onConfirm={async () => {
          if (removeTarget) await mcp.removeServer(removeTarget);
          setRemoveTarget(null);
        }}
        onCancel={() => setRemoveTarget(null)}
      />
    </PageShell>
  );
}
