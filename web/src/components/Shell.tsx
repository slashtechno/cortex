// The frame: on wide screens a side rail with the destinations and projects; on narrow ones a bottom bar, hidden inside a task.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation, useMatch, useParams, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, CalendarClock, Folder, House, ListTodo, LogOut, Search, Settings, SquarePen, WifiOff, type LucideIcon } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { newTaskLink } from "../lib/nav.ts";
import { api } from "../lib/api.ts";
import { useLive, useTaskGone } from "../lib/hooks.ts";
import type { StreamState } from "../lib/stream.ts";
import { useProjects, useTasks } from "../lib/ownership.ts";
import { browserZone, useZoneState, ZoneContext } from "../lib/time.ts";
import { ProjectTree } from "./ProjectTree.tsx";
import { SearchPalette } from "./SearchPalette.tsx";

type Live = StreamState & { loadEarlier: () => Promise<void> };
const LiveContext = createContext<Live>({ view: null, connected: false, loadEarlier: async () => {} });
export const useLiveView = () => useContext(LiveContext);

const SearchContext = createContext<() => void>(() => {});
/** Opens the task search palette. */
export const useOpenSearch = () => useContext(SearchContext);

// Apple platforms name the shortcut with Command; the rest with Ctrl.
const SEARCH_KEY = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘K" : "Ctrl K";

/** The palette, opened by Cmd/Ctrl+K anywhere; it offers the project of the open task or project view as a narrower scope. */
function SearchHost({ taskId, children }: { taskId: string | null; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [params] = useSearchParams();
  const tasks = useTasks();
  const projects = useProjects();
  const projectId = (taskId && tasks.data?.find((t) => t.id === taskId)?.projectId) || params.get("project");
  const p = projectId ? projects.data?.find((x) => x.id === projectId) : undefined;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      setOpen((o) => !o);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <SearchContext value={() => setOpen(true)}>
      {children}
      <SearchPalette open={open} onOpenChange={setOpen} project={p ? { id: p.id, name: p.name } : null} />
    </SearchContext>
  );
}

/** The rail's Search entry, with its shortcut. */
function RailSearch() {
  const open = useOpenSearch();
  return (
    <button type="button" onClick={open} className="press flex h-[var(--row)] w-full items-center gap-2 rounded-1 px-3 text-left text-3 text-ink-2">
      <Search size={16} strokeWidth={1.75} aria-hidden /> <span className="flex-1">Search</span>
      <kbd className="font-mono text-1 text-ink-3">{SEARCH_KEY}</kbd>
    </button>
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
  { to: "/settings", label: "Settings", icon: Settings, bar: true },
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
  const openSearch = useOpenSearch();
  const cell = "press relative flex h-14 flex-col items-center justify-center gap-0.5 text-1";
  return (
    <nav
      aria-label="Main"
      style={{ gridTemplateColumns: `repeat(${shown.length + 1}, minmax(0, 1fr))` }}
      className={cn("inset-x-0 bottom-0 z-30 grid border-t border-rule bg-paper-sunk pb-[env(safe-area-inset-bottom)]", preview ? "absolute" : "fixed md:hidden")}
    >
      {shown.map(({ to, label, icon: Icon, also }, i) => [
        // Search sits after Tasks, the list it searches.
        i === 2 && (
          <button key="search" type="button" onClick={openSearch} className={cn(cell, "text-ink-3")}>
            <Search size={20} strokeWidth={1.75} aria-hidden />
            Search
          </button>
        ),
        <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) => cn(cell, isActive || also?.some((p) => pathname.startsWith(p)) ? "text-ink" : "text-ink-3")}>
          <Icon size={20} strokeWidth={1.75} aria-hidden />
          {label}
          {to === "/" && (
            <span className="absolute top-1.5 left-1/2 ml-2">
              <Waiting />
            </span>
          )}
        </NavLink>,
      ])}
    </nav>
  );
}

export function Shell() {
  const { taskId = null } = useParams();
  const atHome = !!useMatch("/");
  const home = useQuery({ queryKey: ["home"], queryFn: api.home, staleTime: Infinity });
  const zone = useZoneState();
  const qc = useQueryClient();
  // A server with no zone but UTC takes the first browser's; one chosen in Settings or set by TZ is kept.
  useEffect(() => {
    if (zone.data?.source === "default" && browserZone() !== zone.data.zone)
      void api.setTimeZone(browserZone()).then(
        (s) => qc.setQueryData(["timezone"], s),
        () => {},
      );
  }, [zone.data, qc]);
  // Home's feed has no task page; its links open Home.
  const isHome = !!taskId && taskId === home.data?.taskId;
  // A deleted task has no stream; the page says so instead of reconnecting forever.
  const gone = useTaskGone(isHome ? null : taskId);
  // Home streams its feed; a task page streams its task.
  const live = useLive(gone || isHome ? null : (taskId ?? (atHome ? (home.data?.taskId ?? null) : null)));
  if (isHome) return <Navigate to="/" replace />;
  return (
    <LiveContext value={live}>
      <ZoneContext value={zone.data?.zone ?? null}>
        <SearchHost taskId={taskId}>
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
                <RailSearch />
                {DESTINATIONS.filter((d) => d.rail).map((d) => (
                  <RailLink key={d.to} {...d} />
                ))}
              </div>
              <ProjectTree className="mt-3 min-h-0 flex-1 overflow-y-auto border-t border-rule px-2 pt-2 pb-4" />
              <div className="border-t border-rule px-2 py-2">
                <RailLink to="/settings" label="Settings" icon={Settings} />
                <SignOut />
              </div>
            </aside>
            <main className={cn("min-w-0 flex-1", !taskId && "max-md:pb-[calc(3.5rem+env(safe-area-inset-bottom))]")}>
              {!live.connected && taskId && !gone && (
                <div role="status" className="flex items-center gap-2 border-b border-rule bg-signal-wash px-4 py-2 text-2 text-signal-ink">
                  <WifiOff size={14} strokeWidth={1.75} aria-hidden /> Reconnecting
                </div>
              )}
              <Outlet />
            </main>
            {!taskId && <BottomBar />}
          </div>
        </SearchHost>
      </ZoneContext>
    </LiveContext>
  );
}
