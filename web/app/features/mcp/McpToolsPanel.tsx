import { Notice } from "../../components/Notice.tsx";
import { Pill } from "../../components/Pill.tsx";
import { ToolNameCode, ToolDescriptionText } from "../../components/ToolText.tsx";
import { ListSkeleton } from "../../components/ListSkeleton.tsx";
import { RowAction } from "../../components/RowAction.tsx";
import { PolicyPill, PolicyControl, TOOL_DEFAULT_HINT, type Policy } from "../shared/policy.tsx";
import type { ToolsState } from "./types.ts";

// Each tool of a service with the policy that applies and its own setting. A tool set to Default follows the service.
export function McpToolsPanel({
  state,
  onSetPolicy,
  onSetAll,
}: {
  state: ToolsState | undefined;
  onSetPolicy: (toolName: string, policy: Policy | null) => void;
  onSetAll: (policy: Policy | null) => void;
}) {
  if (!state || state === "loading") return <ListSkeleton rows={2} rowClassName="h-10" />;
  if ("error" in state) return <Notice className="py-1">Couldn't connect: {state.error}</Notice>;
  if (state.length === 0) return <Notice variant="muted" className="py-1">This service declares no tools.</Notice>;

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>Set every tool to</span>
        <RowAction onClick={() => onSetAll("allow")}>Allow</RowAction>
        <RowAction onClick={() => onSetAll("ask")}>Ask</RowAction>
        <RowAction onClick={() => onSetAll("deny")}>Deny</RowAction>
        <RowAction onClick={() => onSetAll(null)}>Default</RowAction>
      </div>
      {/* Capped so a 40-tool service scrolls inside the panel instead of stretching the page. */}
      <ul className="grid max-h-96 gap-2 overflow-y-auto pr-1">
        {state.map((t) => (
          <li key={t.name} className="grid gap-2 rounded-lg border bg-background p-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:gap-4">
            <div className="grid min-w-0 gap-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <ToolNameCode name={t.name} className="break-all" />
                {t.readOnly && <Pill title="The service declares this tool read-only.">Read-only</Pill>}
                <PolicyPill policy={t.policy} />
              </div>
              <ToolDescriptionText description={t.description} className="line-clamp-3" />
            </div>
            <PolicyControl value={t.override} label={`Policy for ${t.name}`} defaultHint={TOOL_DEFAULT_HINT} onChange={(p) => onSetPolicy(t.name, p)} />
          </li>
        ))}
      </ul>
    </div>
  );
}
