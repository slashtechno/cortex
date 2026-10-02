import { Pencil, Trash2 } from "lucide-react";
import { cn } from "../../lib/cn.ts";
import type { SessionSummary } from "../../lib/groupSessions.ts";
import { IconButton } from "../IconButton.tsx";
import { StatusDot } from "../StatusBadge.tsx";

// Rename and delete, rendered twice by SessionRow: hover-revealed from `sm` up, always visible on touch.
function RowActions({ onRename, onDelete, hoverStyled }: { onRename: () => void; onDelete: () => void; hoverStyled: boolean }) {
  return (
    <>
      <IconButton label="Rename chat" onClick={onRename} className={cn(hoverStyled && "hover:bg-background hover:text-foreground")}>
        <Pencil className="size-3.5" />
      </IconButton>
      <IconButton label="Delete chat" onClick={onDelete} className={cn("text-destructive", hoverStyled && "hover:bg-background")}>
        <Trash2 className="size-3.5" />
      </IconButton>
    </>
  );
}

export function SessionRow({
  s,
  active,
  onSelect,
  onRename,
  onDelete,
  indent,
}: {
  s: SessionSummary;
  active: boolean;
  onSelect: () => void;
  onRename: () => void;
  onDelete: () => void;
  // Indents a run listed inside a job group.
  indent?: boolean;
}) {
  return (
    <div
      className={cn(
        "group flex items-center justify-between rounded-lg border-l-2 border-transparent py-1.5 text-sm transition-colors hover:bg-muted",
        indent ? "pl-5 pr-2" : "px-2",
        active && "border-l-primary bg-muted"
      )}
    >
      <button onClick={onSelect} className="flex min-w-0 flex-1 items-center gap-2 text-left">
        {/* A dot, not a pill: WAITING_FOR_CONFIRMATION would eat the title's width. FINISHED is the common case and gets none. */}
        {s.status !== "FINISHED" && <StatusDot status={s.status} />}
        <span className="min-w-0 flex-1 truncate">{s.title ?? new Date(s.updatedAt).toLocaleString()}</span>
      </button>
      {/* Removed from layout (not just transparent) when hidden, so the title keeps the full width. */}
      <span className="ml-1 hidden shrink-0 gap-0.5 text-muted-foreground sm:group-hover:flex">
        <RowActions onRename={onRename} onDelete={onDelete} hoverStyled />
      </span>
      <span className="ml-1 flex shrink-0 gap-0.5 text-muted-foreground sm:hidden">
        <RowActions onRename={onRename} onDelete={onDelete} hoverStyled={false} />
      </span>
    </div>
  );
}
