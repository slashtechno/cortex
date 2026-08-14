import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../lib/api.ts";
import { StatusBadge } from "./StatusBadge.tsx";
import { Button } from "./ui/button.tsx";
import { cn } from "../lib/cn.ts";
import { Plus, X } from "lucide-react";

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
        {/* FINISHED is the overwhelming common case for past chats — a badge
            on every single row just repeats the same green pill down the
            list, so it's only shown for statuses worth flagging. */}
        {s.status !== "FINISHED" && <StatusBadge status={s.status} />}
      </button>
      <span className="ml-1 hidden shrink-0 gap-1 text-xs text-muted-foreground group-hover:flex">
        <button onClick={onRename} className="px-1 hover:underline" title="Rename">
          rename
        </button>
        <button onClick={onDelete} className="px-1 text-destructive hover:underline" title="Delete">
          delete
        </button>
      </span>
    </div>
  );
}

// The backend already tracked every session as a first-class row with its
// own event log (see db/sessions.ts) — this was the one piece missing on
// the frontend: a way to actually reach a past conversation instead of
// pasting its id into the URL.
//
// Two render modes: "sidebar" (desktop — persistent column next to the
// conversation, always populated) and "panel" (mobile — the original
// toggle-button-reveals-a-list behavior, used where there isn't room for a
// permanent column). Both share the same fetch/rename/delete logic below.
export function ChatList({
  activeSessionId,
  variant = "panel",
}: {
  activeSessionId: string | null;
  variant?: "sidebar" | "panel";
}) {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

  async function refresh() {
    const res = await api.sessions.$get();
    if (res.ok) setSessions(await res.json());
  }

  useEffect(() => {
    if (variant === "sidebar" || open) refresh();
  }, [open, variant]);

  // Sidebar is always mounted, so it needs to notice new/renamed sessions on
  // its own — refresh whenever the active session changes (covers lazy
  // session creation on first send, and switching chats elsewhere).
  useEffect(() => {
    if (variant === "sidebar") refresh();
  }, [variant, activeSessionId]);

  async function newChat() {
    const res = await api.sessions.$post({ json: {} });
    const created = await res.json();
    setOpen(false);
    navigate(`/?session=${created.id}`);
  }

  async function rename(s: SessionSummary) {
    const next = prompt("Rename chat", s.title ?? "");
    if (next === null || !next.trim()) return;
    await api.sessions[":id"].title.$patch({ param: { id: s.id }, json: { title: next.trim() } });
    await refresh();
  }

  async function remove(s: SessionSummary) {
    if (!confirm(`Delete "${s.title ?? "this chat"}"? This can't be undone.`)) return;
    await api.sessions[":id"].$delete({ param: { id: s.id } });
    await refresh();
    if (s.id === activeSessionId) navigate("/");
  }

  if (variant === "sidebar") {
    return (
      <div className="flex h-full flex-col gap-2">
        <Button variant="outline" size="sm" onClick={newChat} className="w-full justify-start gap-2">
          <Plus className="h-4 w-4" /> New chat
        </Button>
        <div className="flex flex-1 flex-col gap-1 overflow-y-auto">
          {sessions.length === 0 && <p className="p-2 text-sm text-muted-foreground">No chats yet.</p>}
          {sessions.map((s) => (
            <SessionRow
              key={s.id}
              s={s}
              active={s.id === activeSessionId}
              onSelect={() => navigate(`/?session=${s.id}`)}
              onRename={() => rename(s)}
              onDelete={() => remove(s)}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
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
              onRename={() => rename(s)}
              onDelete={() => remove(s)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
