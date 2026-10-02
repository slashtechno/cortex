import { Fragment } from "react";
import { TR, TD } from "../../components/ui/table.tsx";
import { AuthCell } from "./AuthCell.tsx";
import { McpToolsPanel } from "./McpToolsPanel.tsx";
import { DefaultSafety, EnabledBadge, ServerActions, ServerIdentity, TestAction, ToolsToggle } from "./ServerCells.tsx";
import type { McpServerCtx, McpServerEntry } from "./types.ts";

export const MCP_TABLE_COLUMNS = 8;

/** Table layout (md and up). */
export function McpServerRow({ server: s, ctx }: { server: McpServerEntry; ctx: McpServerCtx }) {
  return (
    <Fragment>
      <TR>
        <TD>
          <ServerIdentity server={s} ctx={ctx} />
        </TD>
        <TD className="max-w-xs truncate text-xs text-muted-foreground">{s.url}</TD>
        <TD>
          <AuthCell server={s} ctx={ctx} />
        </TD>
        <TD>
          <EnabledBadge server={s} />
        </TD>
        <TD>
          <DefaultSafety server={s} ctx={ctx} />
        </TD>
        <TD>
          <TestAction server={s} ctx={ctx} />
        </TD>
        <TD className="text-xs">
          <ToolsToggle server={s} ctx={ctx} />
        </TD>
        <TD className="whitespace-nowrap text-right text-xs">
          <ServerActions server={s} ctx={ctx} />
        </TD>
      </TR>
      {ctx.expandedTools.has(s.id) && (
        <TR>
          <TD colSpan={MCP_TABLE_COLUMNS} className="bg-muted/30">
            <ToolsPanelFor server={s} ctx={ctx} />
          </TD>
        </TR>
      )}
    </Fragment>
  );
}

export function ToolsPanelFor({ server: s, ctx }: { server: McpServerEntry; ctx: McpServerCtx }) {
  return (
    <McpToolsPanel
      state={ctx.toolLists[s.id]}
      onToggleEnabled={(toolName, enabled) => ctx.onToggleToolEnabled(s.id, toolName, enabled)}
      onSetTrust={(toolName, trust) => ctx.onSetToolTrust(s.id, toolName, trust)}
      onSetAllEnabled={(enabled) => ctx.onSetAllToolsEnabled(s.id, enabled)}
    />
  );
}
