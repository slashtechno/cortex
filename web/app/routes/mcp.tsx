import { useState } from "react";
import { PageShell, PageHeader } from "../components/PageShell.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { Callout } from "../components/Callout.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { ListSkeleton } from "../components/ListSkeleton.tsx";
import { ConnectionCard } from "../features/mcp/ConnectionCard.tsx";
import { AddServerForm } from "../features/mcp/AddServerForm.tsx";
import { useMcpServers } from "../features/mcp/useMcpServers.ts";
import { useMcpTools } from "../features/mcp/useMcpTools.ts";
import { useVaultInfo } from "../features/shared/useVaultInfo.ts";
import type { McpServerCtx } from "../features/mcp/types.ts";

export default function Connections() {
  const mcp = useMcpServers();
  const vault = useVaultInfo();
  const tools = useMcpTools(mcp.servers, mcp.oauthStatus, mcp.setError);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);

  const ctx: McpServerCtx = {
    oauthStatus: mcp.oauthStatus,
    vaultKeys: vault.names,
    testResults: mcp.testResults,
    toolLists: tools.toolLists,
    expandedTools: tools.expanded,
    actions: mcp.actions,
    onVaultKeySaved: vault.refresh,
    onRemove: setRemoveTarget,
    onToggleToolsPanel: tools.togglePanel,
    onSetToolPolicy: tools.setToolPolicy,
    onSetAllToolPolicies: tools.setAllToolPolicies,
    onAuthChanged: mcp.refreshOauthStatus,
  };

  return (
    <PageShell>
      <PageHeader
        title="Connections"
        description="Services the agent can use, such as Notion, Gmail and GitHub. Remote MCP servers over HTTP. A change reaches the agent on its next message."
      />

      {mcp.callbackNotice && (
        <Callout tone={mcp.callbackNotice.ok ? "success" : "error"}>{mcp.callbackNotice.text}</Callout>
      )}
      {mcp.error && (
        <Callout tone="error" onDismiss={() => mcp.setError("")}>
          {mcp.error}
        </Callout>
      )}

      {mcp.servers === null ? (
        <ListSkeleton rows={2} rowClassName="h-40" />
      ) : mcp.servers.length === 0 ? (
        <EmptyState title="No services yet">Add a remote MCP server below.</EmptyState>
      ) : (
        <div className="grid gap-4">
          {mcp.servers.map((s) => (
            <ConnectionCard key={s.id} server={s} ctx={ctx} />
          ))}
        </div>
      )}

      <AddServerForm onAdd={mcp.addServer} />

      <ConfirmDialog
        open={removeTarget !== null}
        title="Remove service"
        description={`Remove "${removeTarget}"? The agent loses access to its tools immediately.`}
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (removeTarget) await mcp.removeServer(removeTarget);
          setRemoveTarget(null);
        }}
        onCancel={() => setRemoveTarget(null)}
      />
    </PageShell>
  );
}
