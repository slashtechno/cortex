import { Checkbox } from "../../components/ui/checkbox.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.tsx";
import { Notice } from "../../components/Notice.tsx";
import { ToolNameCode, ToolDescriptionText } from "../../components/ToolText.tsx";
import { ListSkeleton } from "../../components/ListSkeleton.tsx";
import { RowAction } from "../../components/RowAction.tsx";
import { TRUST_LABEL } from "../shared/safety.tsx";
import type { ToolTrust, ToolsState } from "./types.ts";

// Per-tool enable/disable and trust, shown under a server. A disabled tool stays listed (unchecked)
// so it can be turned back on.
export function McpToolsPanel({
  state,
  onToggleEnabled,
  onSetTrust,
  onSetAllEnabled,
}: {
  state: ToolsState | undefined;
  onToggleEnabled: (toolName: string, enabled: boolean) => void;
  onSetTrust: (toolName: string, trust: ToolTrust | null) => void;
  onSetAllEnabled: (enabled: boolean) => void;
}) {
  if (!state || state === "loading") return <ListSkeleton rows={2} rowClassName="h-6" />;
  if ("error" in state) return <Notice className="py-1">Couldn't connect: {state.error}</Notice>;
  if (state.length === 0) return <Notice variant="muted" className="py-1">This server declares no tools.</Notice>;

  return (
    <div className="flex flex-col gap-1 py-1">
      <div className="flex items-center gap-3 px-1.5">
        <RowAction onClick={() => onSetAllEnabled(true)}>Select all</RowAction>
        <RowAction onClick={() => onSetAllEnabled(false)}>Deselect all</RowAction>
      </div>
      {/* Capped so a 40-tool server scrolls inside the panel instead of stretching the page. */}
      <div className="flex max-h-80 flex-col gap-1 overflow-y-auto">
        {state.map((t) => (
          <div key={t.name} className="flex flex-wrap items-start gap-x-3 gap-y-1 rounded-md px-1.5 py-1">
            <Checkbox checked={t.enabled} onCheckedChange={(v) => onToggleEnabled(t.name, v === true)} className="mt-0.5" />
            <div className="min-w-0 flex-1 basis-40">
              <ToolNameCode name={t.name} />
              <ToolDescriptionText description={t.description} className="text-[11px]" />
            </div>
            <div className="w-full pl-7 sm:w-52 sm:shrink-0 sm:pl-0">
              <Select
                value={t.trust ?? "default"}
                onValueChange={(v) => onSetTrust(t.name, v === "default" ? null : (v as ToolTrust))}
              >
                <SelectTrigger className="h-8 w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">Use server default</SelectItem>
                  <SelectItem value="sandboxed">{TRUST_LABEL.sandboxed}</SelectItem>
                  <SelectItem value="egress">{TRUST_LABEL.egress}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
