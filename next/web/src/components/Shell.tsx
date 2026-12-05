// The frame: a side rail with tasks on wide screens; on narrow ones the task list is the home page.
import { createContext, useContext } from "react";
import { Link, NavLink, Outlet, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Plus, WifiOff } from "lucide-react";
import { cn } from "cn";
import { api } from "../lib/api.ts";
import { useLive } from "../lib/hooks.ts";
import type { StreamState } from "../lib/stream.ts";
import { StatusGlyph, stateOf } from "./Status.tsx";

const LiveContext = createContext<StreamState>({ view: null, connected: false });
export const useLiveView = () => useContext(LiveContext);

export function TaskList({ className }: { className?: string }) {
  const tasks = useQuery({ queryKey: ["tasks"], queryFn: api.tasks });
  if (tasks.error) return <p className="px-3 py-2 text-2 text-fail">{tasks.error.message}</p>;
  if (tasks.data?.length === 0) return <p className="px-3 py-2 text-2 text-ink-3">No tasks yet.</p>;
  return (
    <nav aria-label="Tasks" className={cn("flex flex-col", className)}>
      {tasks.data?.map((t) => (
        <NavLink
          key={t.id}
          to={`/t/${t.id}`}
          className={({ isActive }) => cn("press flex h-[var(--row)] items-center gap-2 rounded-1 px-3 text-3", isActive ? "bg-ink-wash text-ink" : "text-ink-2")}
        >
          <StatusGlyph state={stateOf(t.status)} />
          <span className="min-w-0 flex-1 truncate">{t.title || "Untitled"}</span>
        </NavLink>
      ))}
    </nav>
  );
}

export function Shell() {
  const { taskId = null } = useParams();
  const live = useLive(taskId);
  return (
    <LiveContext value={live}>
      <div className="flex min-h-dvh">
        <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r border-rule bg-paper-sunk md:flex">
          <div className="flex h-14 items-center justify-between px-4">
            <Link to="/" className="font-mono text-2 font-medium tracking-tight text-ink">cortex</Link>
          </div>
          <div className="px-2">
            <Link to="/" className="press flex h-[var(--row)] items-center gap-2 rounded-1 px-3 text-3 text-ink">
              <Plus size={16} strokeWidth={1.75} aria-hidden /> New task
            </Link>
          </div>
          <div className="mt-3 border-t border-rule px-2 pt-3 font-mono text-1 text-ink-3"><span className="px-3">tasks</span></div>
          <TaskList className="mt-1 min-h-0 flex-1 overflow-y-auto px-2 pb-4" />
        </aside>
        <main className="min-w-0 flex-1">
          {!live.connected && taskId && (
            <div role="status" className="flex items-center gap-2 border-b border-rule bg-signal-wash px-4 py-2 text-2 text-signal-ink">
              <WifiOff size={14} strokeWidth={1.75} aria-hidden /> Reconnecting
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </LiveContext>
  );
}
