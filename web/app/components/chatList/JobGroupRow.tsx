import { Trash2 } from "lucide-react";
import { isAwaitingApproval } from "../../lib/sessionStatus.ts";
import type { SessionSummary } from "../../lib/groupSessions.ts";
import { IconButton } from "../IconButton.tsx";
import { SessionRow } from "./SessionRow.tsx";

// All runs of a recurring job under the job's name. Open while a run is active or awaiting approval.
export function JobGroupRow({
  title,
  sessions,
  activeSessionId,
  onSelect,
  onRename,
  onDelete,
  onReview,
  onDeleteGroup,
}: {
  title: string;
  sessions: SessionSummary[];
  activeSessionId: string | null;
  onSelect: (s: SessionSummary) => void;
  onRename: (s: SessionSummary) => void;
  onDelete: (s: SessionSummary) => void;
  onReview: () => void;
  onDeleteGroup: () => void;
}) {
  const pendingCount = sessions.filter((s) => isAwaitingApproval(s.status)).length;
  const containsActive = sessions.some((s) => s.id === activeSessionId);
  // Buttons inside <summary> must stop the click from also toggling the disclosure.
  const inSummary = (action: () => void) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    action();
  };
  return (
    <details className="rounded-lg" open={containsActive || pendingCount > 0}>
      <summary className="flex cursor-pointer select-none items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-muted">
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {pendingCount > 0 ? (
          <button
            onClick={inSummary(onReview)}
            className="shrink-0 whitespace-nowrap rounded-full bg-warning/20 px-1.5 py-0.5 text-xs font-medium text-warning hover:bg-warning/30"
          >
            {pendingCount} pending — review
          </button>
        ) : (
          <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">{sessions.length} runs</span>
        )}
        {/* Deletes every chat this job created; the job itself keeps running. */}
        <IconButton
          label="Delete all chats from this job"
          onClick={inSummary(onDeleteGroup)}
          className="shrink-0 text-muted-foreground hover:bg-background hover:text-destructive"
        >
          <Trash2 className="size-3.5" />
        </IconButton>
      </summary>
      <div className="flex flex-col gap-0.5">
        {sessions.map((s) => (
          <SessionRow
            key={s.id}
            s={s}
            indent
            active={s.id === activeSessionId}
            onSelect={() => onSelect(s)}
            onRename={() => onRename(s)}
            onDelete={() => onDelete(s)}
          />
        ))}
      </div>
    </details>
  );
}
