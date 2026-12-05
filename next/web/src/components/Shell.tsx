// The frame: a side rail with tasks on wide screens; on narrow ones the task list is the home page.
import { createContext, useContext, useState } from "react";
import { Link, NavLink, Outlet, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut, Plus, WifiOff } from "lucide-react";
import { cn } from "cn";
import type { TaskSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { useLive } from "../lib/hooks.ts";
import type { StreamState } from "../lib/stream.ts";
import { StatusGlyph, stateOf } from "./Status.tsx";

const LiveContext = createContext<StreamState>({ view: null, connected: false });
export const useLiveView = () => useContext(LiveContext);

/** One task in the list; a parked task says it is waiting under its title. */
export function TaskRow({ task: t }: { task: Pick<TaskSummary, "id" | "title" | "status"> }) {
  const state = stateOf(t.status);
  return (
    <NavLink
      to={`/t/${t.id}`}
      className={({ isActive }) => cn("press flex min-h-[var(--row)] items-center gap-2 rounded-1 px-3 py-1 text-3", isActive ? "bg-ink-wash text-ink" : "text-ink-2")}
    >
      <StatusGlyph state={state} />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{t.title || "Untitled"}</span>
        {state === "waiting" && <span className="block font-mono text-1 text-signal-ink">Waiting for you</span>}
      </span>
    </NavLink>
  );
}

export function TaskList({ className }: { className?: string }) {
  const tasks = useQuery({ queryKey: ["tasks"], queryFn: api.tasks });
  if (tasks.error) return <p className="px-3 py-2 text-2 text-fail">{tasks.error.message}</p>;
  if (tasks.data?.length === 0) return <p className="px-3 py-2 text-2 text-ink-3">No tasks yet.</p>;
  return (
    <nav aria-label="Tasks" className={cn("flex flex-col", className)}>
      {tasks.data?.map((t) => <TaskRow key={t.id} task={t} />)}
    </nav>
  );
}

export function SignOut({ className }: { className?: string }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className={className}>
      <button
        type="button"
        onClick={() =>
          api.logout().then(
            () => qc.setQueryData(["auth"], { signedIn: false, firstLogin: false }),
            (e: Error) => setError(e.message),
          )
        }
        className="press flex h-[var(--row)] w-full items-center gap-2 rounded-1 px-3 text-3 text-ink-2"
      >
        <LogOut size={16} strokeWidth={1.75} aria-hidden /> Sign out
      </button>
      {error && <p role="alert" className="px-3 text-2 text-fail">{error}</p>}
    </div>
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
          <SignOut className="border-t border-rule px-2 py-2" />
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
