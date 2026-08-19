import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../lib/api.ts";
import { StatusBadge } from "./StatusBadge.tsx";
import { Button } from "./ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog.tsx";
import { cn } from "../lib/cn.ts";
import { Plus, X, Pencil, Trash2 } from "lucide-react";
import { Input } from "./ui/input.tsx";

interface SessionSummary {
  id: string;
  title: string | null;
  status: string;
  updatedAt: string;
}

function SessionRow({
  s,
  active,
  onSelect,
  onRename,
  onDelete,
}: {
  s: SessionSummary;
  active: boolean;
  onSelect: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  return (
    <div
      className={cn(
        "group flex items-center justify-between rounded-lg border-l-2 border-transparent px-2 py-1.5 text-sm transition-colors hover:bg-muted",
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
        <button onClick={onRename} className="rounded p-1 hover:bg-background hover:text-foreground" title="Rename">
          <Pencil className="size-3.5" />
        </button>
        <button onClick={onDelete} className="rounded p-1 text-destructive hover:bg-background" title="Delete">
          <Trash2 className="size-3.5" />
        </button>
      </span>
      {/* Touch has no hover — same actions, always visible below sm. */}
      <span className="ml-1 flex shrink-0 gap-0.5 text-muted-foreground sm:hidden">
        <button onClick={onRename} className="rounded p-1" title="Rename">
          <Pencil className="size-3.5" />
        </button>
        <button onClick={onDelete} className="rounded p-1 text-destructive" title="Delete">
          <Trash2 className="size-3.5" />
        </button>
      </span>
    </div>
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

  const list = (
    <>
      {sessions.length === 0 && <p className="p-2 text-sm text-muted-foreground">No chats yet.</p>}
      {sessions.map((s) => (
        <SessionRow
          key={s.id}
          s={s}
          active={s.id === activeSessionId}
          onSelect={() => {
            setOpen(false);
            navigate(`/?session=${s.id}`);
          }}
          onRename={() => {
            setRenameTarget(s);
            setRenameDraft(s.title ?? "");
          }}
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

      <Dialog open={!!deleteTarget} onOpenChange={(v) => !v && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete chat</DialogTitle>
            <DialogDescription>
              Delete "{deleteTarget?.title ?? "this chat"}"? This can't be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmDelete}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
