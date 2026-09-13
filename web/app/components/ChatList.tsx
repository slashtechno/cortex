import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../lib/api.ts";
import { StatusDot } from "./StatusBadge.tsx";
import { Button } from "./ui/button.tsx";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { BatchApprovalDialog } from "./BatchApprovalDialog.tsx";
import { cn } from "../lib/cn.ts";
import { Plus, X, Pencil, Trash2 } from "lucide-react";
import { Input } from "./ui/input.tsx";

interface SessionSummary {
  id: string;
  title: string | null;
  status: string;
  updatedAt: string;
  jobId: string | null;
}

// Rename/delete icon buttons, shared by SessionRow's hover (desktop) and always-visible (touch)
// variants below — previously duplicated verbatim except for which wrapper span showed them.
function RowActions({ onRename, onDelete, hoverStyled }: { onRename: () => void; onDelete: () => void; hoverStyled: boolean }) {
  return (
    <>
      <button
        onClick={onRename}
        className={cn("rounded p-1", hoverStyled && "hover:bg-background hover:text-foreground")}
        title="Rename"
      >
        <Pencil className="size-3.5" />
      </button>
      <button onClick={onDelete} className={cn("rounded p-1 text-destructive", hoverStyled && "hover:bg-background")} title="Delete">
        <Trash2 className="size-3.5" />
      </button>
    </>
  );
}

function SessionRow({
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
  // True for a row rendered inside a collapsed-job group (see JobGroupRow) — indented so
  // it reads as a member of the group rather than a sibling top-level chat.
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
        {/* FINISHED is the common case — only flag statuses worth flagging. A dot rather than a
            text pill so a verbose status (WAITING_FOR_CONFIRMATION) never eats into the title's
            width — the title is what identifies the row, the dot is a secondary signal. */}
        {s.status !== "FINISHED" && <StatusDot status={s.status} />}
        <span className="min-w-0 flex-1 truncate">{s.title ?? new Date(s.updatedAt).toLocaleString()}</span>
      </button>
      {/* Icon-only and actually removed from layout (not just opacity-0) when hidden, so an idle
          row's title gets the full row width instead of always reserving space for these two. */}
      <span className="ml-1 hidden shrink-0 gap-0.5 text-muted-foreground sm:group-hover:flex">
        <RowActions onRename={onRename} onDelete={onDelete} hoverStyled />
      </span>
      {/* Touch has no hover — same actions, always visible below sm. */}
      <span className="ml-1 flex shrink-0 gap-0.5 text-muted-foreground sm:hidden">
        <RowActions onRename={onRename} onDelete={onDelete} hoverStyled={false} />
      </span>
    </div>
  );
}

// Every run of a recurring job is grouped under the job's own name (real job_id relation, not
// the old title-string-matching heuristic — see the rewrite plan's "job runs as a first-class
// relation" section) instead of showing as N unrelated top-level chats. Collapsed by default
// (native <details>, same idiom as ToolCallBubble/ReasoningBubble in MessageBubble.tsx) unless a
// run inside is pending approval or currently open — every past run is still one click away,
// nothing gets silently dropped from the list.
function JobGroupRow({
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
  const pendingCount = sessions.filter((s) => s.status === "WAITING_FOR_CONFIRMATION").length;
  const containsActive = sessions.some((s) => s.id === activeSessionId);
  return (
    <details className="rounded-lg" open={containsActive || pendingCount > 0}>
      <summary className="flex cursor-pointer select-none items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-muted">
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {pendingCount > 0 ? (
          <button
            // Bulk-review entry point for this job's paused runs — stopPropagation so it opens
            // the dialog instead of also toggling the <details> disclosure underneath it.
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onReview();
            }}
            className="shrink-0 whitespace-nowrap rounded-full bg-warning/20 px-1.5 py-0.5 text-xs font-medium text-warning hover:bg-warning/30"
          >
            {pendingCount} pending — review
          </button>
        ) : (
          <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">{sessions.length} runs</span>
        )}
        <button
          // Deletes every chat this job has ever created — not the job itself, which (if still
          // approved) keeps running and creates fresh sessions on its own schedule. stopPropagation
          // for the same reason the review button above needs it: this sits inside <summary>.
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onDeleteGroup();
          }}
          className="shrink-0 rounded p-1 text-muted-foreground hover:bg-background hover:text-destructive"
          title="Delete all chats from this job"
        >
          <Trash2 className="size-3.5" />
        </button>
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

// Two render modes: "sidebar" (desktop, persistent column) and "panel"
// (mobile, toggle-button-reveals-a-list). Both share the fetch/rename/delete
// logic below.
export function ChatList({
  activeSessionId,
  variant = "panel",
}: {
  activeSessionId: string | null;
  variant?: "sidebar" | "panel";
}) {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [jobNames, setJobNames] = useState<Map<string, string>>(new Map());
  const [open, setOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<SessionSummary | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SessionSummary | null>(null);
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<{ jobId: string; title: string; count: number } | null>(
    null
  );
  const [reviewTarget, setReviewTarget] = useState<{ jobId: string; title: string } | null>(null);
  const navigate = useNavigate();

  async function refresh() {
    const [sessionsRes, jobsRes] = await Promise.all([api.sessions.$get(), api.jobs.$get()]);
    if (sessionsRes.ok) setSessions(await sessionsRes.json());
    if (jobsRes.ok) setJobNames(new Map((await jobsRes.json()).map((j) => [j.id, j.name])));
  }

  // Sidebar is always mounted, so it needs to notice new/renamed sessions on
  // its own — refresh whenever the active session changes (covers lazy
  // session creation on first send, and switching chats elsewhere).
  useEffect(() => {
    if (variant === "sidebar" || open) refresh();
  }, [variant, open, activeSessionId]);

  async function newChat() {
    const res = await api.sessions.$post({ json: {} });
    const created = await res.json();
    setOpen(false);
    navigate(`/?session=${created.id}`);
  }

  async function confirmRename() {
    if (!renameTarget || !renameDraft.trim()) return;
    await api.sessions[":id"].title.$patch({ param: { id: renameTarget.id }, json: { title: renameDraft.trim() } });
    setRenameTarget(null);
    await refresh();
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    await api.sessions[":id"].$delete({ param: { id: deleteTarget.id } });
    const wasActive = deleteTarget.id === activeSessionId;
    setDeleteTarget(null);
    await refresh();
    if (wasActive) navigate("/");
  }

  async function confirmDeleteGroup() {
    if (!deleteGroupTarget) return;
    const { jobId } = deleteGroupTarget;
    const wasActiveInGroup = sessions.some((s) => s.jobId === jobId && s.id === activeSessionId);
    await api.jobs[":id"].sessions.$delete({ param: { id: jobId } });
    setDeleteGroupTarget(null);
    await refresh();
    if (wasActiveInGroup) navigate("/");
  }

  const pendingCount = sessions.filter((s) => s.status === "WAITING_FOR_CONFIRMATION").length;

  // Every run of a recurring job shares its real job_id (a first-class relation under the
  // rewrite's schema, not a matching-title guess) — grouped under one row instead of N unrelated
  // top-level chats. A lone run stays a normal row (grouping a single item is an extra click for
  // no decluttering benefit, same rule the old title-based grouping followed); a chat session
  // (jobId: null) always stays an individual row too.
  const byJobId = new Map<string, SessionSummary[]>();
  const ungrouped: SessionSummary[] = [];
  for (const s of sessions) {
    if (s.jobId) (byJobId.get(s.jobId) ?? byJobId.set(s.jobId, []).get(s.jobId)!).push(s);
    else ungrouped.push(s);
  }
  type Row = { kind: "group"; jobId: string; title: string; sessions: SessionSummary[] } | { kind: "session"; s: SessionSummary };
  const rows: Row[] = [];
  for (const [jobId, group] of byJobId) {
    if (group.length > 1) rows.push({ kind: "group", jobId, title: jobNames.get(jobId) ?? group[0]!.title ?? "Scheduled job", sessions: group });
    else rows.push({ kind: "session", s: group[0]! });
  }
  for (const s of ungrouped) rows.push({ kind: "session", s });

  const needsDecision = (r: Row) => (r.kind === "group" ? r.sessions.some((s) => s.status === "WAITING_FOR_CONFIRMATION") : r.s.status === "WAITING_FOR_CONFIRMATION");
  // Needs-a-decision rows bubble to the top regardless of recency — a scheduled job that paused
  // for approval three days ago is more actionable than an idle chat from an hour ago, and
  // burying it mid-list by recency alone is what makes a growing pile of them feel like clutter
  // instead of a clear to-do. Stable sort keeps each bucket's relative (recency) order intact.
  const sortedRows = [...rows].sort((a, b) => Number(needsDecision(b)) - Number(needsDecision(a)));

  const selectSession = (s: SessionSummary) => {
    setOpen(false);
    navigate(`/?session=${s.id}`);
  };
  const startRename = (s: SessionSummary) => {
    setRenameTarget(s);
    setRenameDraft(s.title ?? "");
  };

  const list = (
    <>
      {sessions.length === 0 && <p className="p-2 text-sm text-muted-foreground">No chats yet.</p>}
      {pendingCount > 0 && (
        <p className="px-2 pb-1 text-xs font-medium text-warning">{pendingCount} awaiting your approval</p>
      )}
      {sortedRows.map((r) =>
        r.kind === "group" ? (
          <JobGroupRow
            key={r.jobId}
            title={r.title}
            sessions={r.sessions}
            activeSessionId={activeSessionId}
            onSelect={selectSession}
            onRename={startRename}
            onDelete={setDeleteTarget}
            onReview={() => setReviewTarget({ jobId: r.jobId, title: r.title })}
            onDeleteGroup={() => setDeleteGroupTarget({ jobId: r.jobId, title: r.title, count: r.sessions.length })}
          />
        ) : (
          <SessionRow
            key={r.s.id}
            s={r.s}
            active={r.s.id === activeSessionId}
            onSelect={() => selectSession(r.s)}
            onRename={() => startRename(r.s)}
            onDelete={() => setDeleteTarget(r.s)}
          />
        )
      )}
    </>
  );

  return (
    <>
      {variant === "sidebar" ? (
        <div className="flex h-full flex-col gap-2">
          <Button variant="outline" size="sm" onClick={newChat} className="w-full justify-start gap-2">
            <Plus className="h-4 w-4" /> New chat
          </Button>
          <div className="flex flex-1 flex-col gap-1 overflow-y-auto">{list}</div>
        </div>
      ) : (
        <div className="mb-3">
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setOpen((v) => !v)} className="gap-2">
              {open ? <X className="h-4 w-4" /> : null}
              {open ? "Hide chats" : "Chats"}
            </Button>
            <Button variant="outline" size="sm" onClick={newChat} className="gap-2">
              <Plus className="h-4 w-4" /> New chat
            </Button>
          </div>
          {open && (
            <div className="mt-2 flex max-h-64 flex-col gap-1 overflow-y-auto rounded-md border border-border p-1">
              {list}
            </div>
          )}
        </div>
      )}

      <Dialog open={!!renameTarget} onOpenChange={(v) => !v && setRenameTarget(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Rename chat</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && confirmRename()}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameTarget(null)}>
              Cancel
            </Button>
            <Button onClick={confirmRename} disabled={!renameDraft.trim()}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleteTarget}
        title="Delete chat"
        description={`Delete "${deleteTarget?.title ?? "this chat"}"? This can't be undone.`}
        confirmLabel="Delete"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={!!deleteGroupTarget}
        title="Delete all chats from this job"
        description={`Delete all ${deleteGroupTarget?.count ?? 0} chat(s) from "${deleteGroupTarget?.title ?? "this job"}"? This can't be undone. The job itself keeps running and will create new chats on its own schedule.`}
        confirmLabel="Delete all"
        onConfirm={confirmDeleteGroup}
        onCancel={() => setDeleteGroupTarget(null)}
      />

      {reviewTarget && (
        <BatchApprovalDialog
          jobId={reviewTarget.jobId}
          jobTitle={reviewTarget.title}
          open={!!reviewTarget}
          onOpenChange={(v) => !v && setReviewTarget(null)}
          onDecided={refresh}
        />
      )}
    </>
  );
}
