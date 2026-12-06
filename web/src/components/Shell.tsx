// The frame: on wide screens a side rail with the destinations and projects; on narrow ones a bottom bar, hidden inside a task.
import { createContext, useContext, useEffect, useState } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation, useMatch, useParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, CalendarClock, Folder, House, ListTodo, LogOut, Settings, SquarePen, WifiOff, type LucideIcon } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { newTaskLink } from "../lib/nav.ts";
import { api } from "../lib/api.ts";
import { useLive } from "../lib/hooks.ts";
import type { StreamState } from "../lib/stream.ts";
import { ProjectTree } from "./ProjectTree.tsx";
import { useTasks } from "../lib/ownership.ts";
import { UpdateBanner } from "./UpdateBanner.tsx";

type Live = StreamState & { loadEarlier: () => Promise<void> };
const LiveContext = createContext<Live>({ view: null, connected: false, loadEarlier: async () => {} });
export const useLiveView = () => useContext(LiveContext);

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
      {error && (
        <p role="alert" className="px-3 text-2 text-fail">
          {error}
        </p>
      )}
    </div>
  );
}

/** `rail` and `bar` say where a destination shows; `also` lists paths that light it up in the bar. */
type Destination = { to: string; label: string; icon: LucideIcon; rail?: boolean; bar?: boolean; also?: string[] };
const DESTINATIONS: Destination[] = [
  { to: "/", label: "Home", icon: House, rail: true, bar: true },
  { to: "/tasks", label: "Tasks", icon: ListTodo, bar: true, also: ["/activity"] },
  { to: "/scheduled", label: "Scheduled", icon: CalendarClock, rail: true, bar: true },
  { to: "/files", label: "Files", icon: Folder, rail: true, bar: true },
  { to: "/activity", label: "Activity", icon: Activity, rail: true },
  { to: "/settings", label: "Settings", icon: Settings, rail: true, bar: true },
];

/** How many things wait for a decision, beside Home. */
function Waiting() {
  const needs = useQuery({ queryKey: ["needs"], queryFn: api.needs });
  const n = needs.data?.actions.length ?? 0;
  if (!n) return null;
  return (
    <span role="status" aria-label={`${n} waiting for you`} className="rounded-1 bg-signal-wash px-1.5 font-mono text-1 text-signal-ink tabular-nums">
      {n}
    </span>
  );
}

function RailLink({ to, label, icon: Icon }: Destination) {
  return (
    <NavLink to={to} end={to === "/"} className={({ isActive }) => cn("press flex h-[var(--row)] items-center gap-2 rounded-1 px-3 text-3", isActive ? "bg-ink-wash text-ink" : "text-ink-2")}>
      <Icon size={16} strokeWidth={1.75} aria-hidden /> <span className="flex-1">{label}</span>
      {to === "/" && <Waiting />}
    </NavLink>
  );
}

/** The destinations at the bottom of a narrow screen, above the home indicator. */
export function BottomBar({ preview = false }: { preview?: boolean }) {
  const { pathname } = useLocation();
  const shown = DESTINATIONS.filter((d) => d.bar);
  return (
    <nav
      aria-label="Main"
      style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}
      className={cn("inset-x-0 bottom-0 z-30 grid border-t border-rule bg-paper-sunk pb-[env(safe-area-inset-bottom)]", preview ? "absolute" : "fixed md:hidden")}
    >
      {shown.map(({ to, label, icon: Icon, also }) => (
        <NavLink
          key={to}
          to={to}
          end={to === "/"}
          className={({ isActive }) =>
            cn("press relative flex h-14 flex-col items-center justify-center gap-0.5 text-1", isActive || also?.some((p) => pathname.startsWith(p)) ? "text-ink" : "text-ink-3")
          }
        >
          <Icon size={20} strokeWidth={1.75} aria-hidden />
          {label}
          {to === "/" && (
            <span className="absolute top-1.5 left-1/2 ml-2">
              <Waiting />
            </span>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

export function Shell() {
  const { taskId = null } = useParams();
  const home = !!useMatch("/");
  const tasks = useTasks();
  const updates = useQuery({ queryKey: ["updates"], queryFn: api.updates, staleTime: Infinity });
  const push = useQuery({ queryKey: ["push"], queryFn: api.push });
  // Schedules and quiet hours need the owner's zone; the server runs in UTC in a container.
  useEffect(() => {
    if (push.data && !push.data.timeZone) void api.setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone).catch(() => {});
  }, [push.data]);
  // The Updates task has no task page; its links open Updates.
  const isUpdates = !!taskId && taskId === updates.data?.taskId;
  // A deleted task has no stream; the page says so instead of reconnecting forever.
  const gone = !!taskId && !isUpdates && !!tasks.data && !tasks.data.some((t) => t.id === taskId);
  // Home streams the Updates thread; a task page streams its task.
  const live = useLive(gone || isUpdates ? null : (taskId ?? (home ? (updates.data?.taskId ?? null) : null)));
  if (isUpdates) return <Navigate to="/" replace />;
  return (
    <LiveContext value={live}>
      <div className="flex min-h-dvh">
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-rule bg-paper-sunk md:flex">
          <div className="flex h-14 items-center justify-between px-4">
            <Link to="/" className="font-mono text-2 font-medium tracking-tight text-ink">
              cortex
            </Link>
          </div>
          <div className="px-2">
            <Link {...newTaskLink()} className="press mb-2 flex h-[var(--row)] items-center gap-2 rounded-1 border border-rule-strong bg-raised px-3 text-3 text-ink">
              <SquarePen size={16} strokeWidth={1.75} aria-hidden /> New task
            </Link>
            {DESTINATIONS.filter((d) => d.rail).map((d) => (
              <RailLink key={d.to} {...d} />
            ))}
          </div>
          <ProjectTree className="mt-3 min-h-0 flex-1 overflow-y-auto border-t border-rule px-2 pt-2 pb-4" />
          <SignOut className="border-t border-rule px-2 py-2" />
        </aside>
        <main className={cn("min-w-0 flex-1", !taskId && "max-md:pb-[calc(3.5rem+env(safe-area-inset-bottom))]")}>
          {!live.connected && taskId && !gone && (
            <div role="status" className="flex items-center gap-2 border-b border-rule bg-signal-wash px-4 py-2 text-2 text-signal-ink">
              <WifiOff size={14} strokeWidth={1.75} aria-hidden /> Reconnecting
            </div>
          )}
          {home && <UpdateBanner />}
          <Outlet />
        </main>
        {!taskId && <BottomBar />}
      </div>
    </LiveContext>
  );
}
