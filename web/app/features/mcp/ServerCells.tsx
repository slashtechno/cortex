import { ChevronDown, ChevronRight } from "lucide-react";
import { Badge } from "../../components/ui/badge.tsx";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { RowAction } from "../../components/RowAction.tsx";
import { SafetyBadge } from "../shared/safety.tsx";
import type { McpServerCtx, McpServerEntry } from "./types.ts";

type CellProps = { server: McpServerEntry; ctx: McpServerCtx };

export function ServerIdentity({ server: s, ctx }: CellProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <code className="text-xs">{s.id}</code>
        {s.builtin && (
          <Badge variant="default" className="text-[10px]">
            built-in
          </Badge>
        )}
      </div>
      <label
        className="flex items-center gap-1.5 py-1 text-xs text-muted-foreground"
        title={`Expose tools as "${s.id}_toolName" instead of the server's own names, so they can't collide with another server's tool of the same name.`}
      >
        <Checkbox checked={s.prefixToolNames} onCheckedChange={() => ctx.actions.togglePrefixToolNames(s)} />
        prefix tool names
      </label>
    </div>
  );
}

export function EnabledBadge({ server: s }: { server: McpServerEntry }) {
  return <Badge variant={s.enabled ? "success" : "default"}>{s.enabled ? "enabled" : "disabled"}</Badge>;
}

export function DefaultSafety({ server: s, ctx }: CellProps) {
  return (
    <div className="flex flex-col items-start gap-0.5">
      <SafetyBadge
        safe={s.defaultSafe}
        title="Applies to any tool from this server left on 'Use server default' in its tools panel. A per-tool choice always wins."
      />
      <RowAction onClick={() => ctx.actions.toggleDefaultSafe(s)}>
        {s.defaultSafe ? "require approval" : "mark safe"}
      </RowAction>
    </div>
  );
}

export function TestAction({ server: s, ctx }: CellProps) {
  return (
    <div className="text-xs text-muted-foreground">
      <RowAction onClick={() => ctx.actions.test(s.id)}>test</RowAction>
      {ctx.testResults[s.id] && <div className="mt-0.5">{ctx.testResults[s.id]}</div>}
    </div>
  );
}

export function ToolsToggle({ server: s, ctx }: CellProps) {
  const open = ctx.expandedTools.has(s.id);
  const list = ctx.toolLists[s.id];
  return (
    <RowAction onClick={() => ctx.onToggleToolsPanel(s.id)}>
      <span className="inline-flex items-center gap-1">
        {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
        {open ? "hide tools" : "manage tools"}
        {Array.isArray(list) && ` (${list.filter((t) => t.enabled).length}/${list.length})`}
      </span>
    </RowAction>
  );
}

export function ServerActions({ server: s, ctx }: CellProps) {
  return (
    <>
      <RowAction onClick={() => ctx.actions.toggleEnabled(s)}>{s.enabled ? "disable" : "enable"}</RowAction>
      {!s.builtin && (
        <RowAction tone="destructive" onClick={() => ctx.onRemove(s.id)}>
          remove
        </RowAction>
      )}
    </>
  );
}
