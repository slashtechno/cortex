import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../lib/api.ts";
import { StatusBadge } from "./StatusBadge.tsx";
import { Button } from "./ui/button.tsx";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { cn } from "../lib/cn.ts";
import { Plus, X, Pencil, Trash2 } from "lucide-react";
import { Input } from "./ui/input.tsx";

interface SessionSummary {
  id: string;
  title: string | null;
  status: string;
  updatedAt: string;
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
  // True for a row rendered inside a collapsed-job group (see GroupedPendingRow) — indented so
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
        <span className="truncate">{s.title ?? new Date(s.updatedAt).toLocaleString()}</span>
        {/* FINISHED is the common case — only flag statuses worth flagging. */}
        {s.status !== "FINISHED" && <StatusBadge status={s.status} />}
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

// A recurring job that keeps false-flagging on the same gate leaves one same-titled
// WAITING_FOR_CONFIRMATION session per run, unbounded — the concrete clutter this collapses.
// Collapsed by default (native <details>, same idiom as ToolCallBubble/ReasoningBubble in
// MessageBubble.tsx) rather than hidden entirely: every stuck session is still one click away,
// nothing gets silently dropped from the list.
function GroupedPendingRow({
  title,
  sessions,
  activeSessionId,
  onSelect,
  onRename,
  onDelete,
}: {
  title: string;
  sessions: SessionSummary[];
  activeSessionId: string | null;
  onSelect: (s: SessionSummary) => void;
  onRename: (s: SessionSummary) => void;
  onDelete: (s: SessionSummary) => void;
}) {
  const containsActive = sessions.some((s) => s.id === activeSessionId);
  return (
    <details className="rounded-lg" open={containsActive}>
      <summary className="flex cursor-pointer select-none items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-muted">
        <span className="truncate">{title}</span>
        <span className="rounded-full bg-warning/20 px-1.5 py-0.5 text-xs font-medium text-warning">
          {sessions.length} waiting for approval
        </span>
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
  const [open, setOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<SessionSummary | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SessionSummary | null>(null);
  const navigate = useNavigate();

  async function refresh() {
    const res = await api.sessions.$get();
    if (res.ok) setSessions(await res.json());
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

  // Needs-a-decision sessions bubble to the top regardless of recency — a scheduled job that
  // paused for approval three days ago is more actionable than an idle chat from an hour ago,
  // and burying it mid-list by recency alone is what makes a growing pile of them feel like
  // clutter instead of a clear to-do.
  const pending = sessions.filter((s) => s.status === "WAITING_FOR_CONFIRMATION");
  const rest = sessions.filter((s) => s.status !== "WAITING_FOR_CONFIRMATION");
  const pendingCount = pending.length;

  // Same-titled pending sessions are almost always the same recurring job failing the same way
  // on every run — collapse those into one group row (GroupedPendingRow) instead of N flat rows.
  // A lone pending session (no other session sharing its title) stays a normal row; grouping a
  // single item would just be an extra click for no decluttering benefit.
  const pendingByTitle = new Map<string, SessionSummary[]>();
  for (const s of pending) {
    const key = s.title ?? s.id;
    (pendingByTitle.get(key) ?? pendingByTitle.set(key, []).get(key)!).push(s);
  }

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
      {[...pendingByTitle.entries()].map(([title, group]) =>
        group.length > 1 ? (
          <GroupedPendingRow
            key={title}
            title={title}
            sessions={group}
            activeSessionId={activeSessionId}
            onSelect={selectSession}
            onRename={startRename}
            onDelete={setDeleteTarget}
          />
        ) : (
          <SessionRow
            key={group[0]!.id}
            s={group[0]!}
            active={group[0]!.id === activeSessionId}
            onSelect={() => selectSession(group[0]!)}
            onRename={() => startRename(group[0]!)}
            onDelete={() => setDeleteTarget(group[0]!)}
          />
        )
      )}
      {rest.map((s) => (
        <SessionRow
          key={s.id}
          s={s}
          active={s.id === activeSessionId}
          onSelect={() => selectSession(s)}
          onRename={() => startRename(s)}
          onDelete={() => setDeleteTarget(s)}
        />
      ))}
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
    </>
  );
}
