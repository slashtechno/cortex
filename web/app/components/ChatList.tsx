import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../lib/api.ts";
import { StatusBadge } from "./StatusBadge.tsx";
import { Button } from "./ui/button.tsx";
import { cn } from "../lib/cn.ts";

interface SessionSummary {
  id: string;
  title: string | null;
  status: string;
  updatedAt: string;
}

// The backend already tracked every session as a first-class row with its
// own event log (see db/sessions.ts) — this was the one piece missing on
// the frontend: a way to actually reach a past conversation instead of
// pasting its id into the URL.
export function ChatList({ activeSessionId }: { activeSessionId: string | null }) {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

  async function refresh() {
    const res = await api.sessions.$get();
    if (res.ok) setSessions(await res.json());
  }

  useEffect(() => {
    if (open) refresh();
  }, [open]);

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

  return (
    <div className="mb-4">
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => setOpen((v) => !v)}>
          {open ? "Hide chats" : "Chats"}
        </Button>
        <Button variant="outline" size="sm" onClick={newChat}>
          New chat
        </Button>
      </div>

      {open && (
        <div className="mt-2 flex max-h-64 flex-col gap-1 overflow-y-auto rounded-md border border-border p-1">
          {sessions.length === 0 && <p className="p-2 text-sm text-muted-foreground">No chats yet.</p>}
          {sessions.map((s) => (
            <div
              key={s.id}
              className={cn(
                "group flex items-center justify-between rounded-md px-2 py-1.5 text-sm hover:bg-muted",
                s.id === activeSessionId && "bg-muted"
              )}
            >
              <button
                onClick={() => {
                  setOpen(false);
                  navigate(`/?session=${s.id}`);
                }}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span className="truncate">{s.title ?? new Date(s.updatedAt).toLocaleString()}</span>
                <StatusBadge status={s.status} />
              </button>
              <span className="ml-1 hidden shrink-0 gap-1 text-xs text-muted-foreground group-hover:flex">
                <button onClick={() => rename(s)} className="px-1 hover:underline" title="Rename">
                  rename
                </button>
                <button onClick={() => remove(s)} className="px-1 text-destructive hover:underline" title="Delete">
                  delete
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
