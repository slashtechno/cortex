import { AuthCell } from "./AuthCell.tsx";
import { ToolsPanelFor } from "./McpServerRow.tsx";
import { DefaultSafety, EnabledBadge, ServerActions, ServerIdentity, TestAction, ToolsToggle } from "./ServerCells.tsx";
import type { McpServerCtx, McpServerEntry } from "./types.ts";

/** Stacked layout (below md). */
export function McpServerCard({ server: s, ctx }: { server: McpServerEntry; ctx: McpServerCtx }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
      <div className="flex items-start justify-between gap-2">
        <ServerIdentity server={s} ctx={ctx} />
        <EnabledBadge server={s} />
      </div>
      <p className="break-all text-xs text-muted-foreground">{s.url}</p>
      <div>
        <p className="mb-1 text-xs font-medium text-muted-foreground">Auth</p>
        <AuthCell server={s} ctx={ctx} />
      </div>
      <div>
        <p className="mb-1 text-xs font-medium text-muted-foreground">Default for tools</p>
        <DefaultSafety server={s} ctx={ctx} />
      </div>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1 text-xs">
        <TestAction server={s} ctx={ctx} />
        <ToolsToggle server={s} ctx={ctx} />
        <ServerActions server={s} ctx={ctx} />
      </div>
      {ctx.expandedTools.has(s.id) && (
        <div className="rounded-md bg-muted/30 p-1">
          <ToolsPanelFor server={s} ctx={ctx} />
        </div>
      )}
    </div>
  );
}
