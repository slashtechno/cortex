// The frame: on wide screens a side rail with the destinations and projects; on narrow ones a bottom bar, hidden inside a task.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useParams, useSearchParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Folder, House, ListTodo, LogOut, Search, Settings, SquarePen, WifiOff, type LucideIcon } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { newTaskLink } from "../lib/nav.ts";
import { api } from "../lib/api.ts";
import { useLive, useTaskGone } from "../lib/hooks.ts";
import { closeRun, closeStale } from "../lib/push.ts";
import { useProjects, useTasks, useNeeds } from "../lib/ownership.ts";
import { browserZone, useZoneState, ZoneContext } from "../lib/time.ts";
import { FormError, iconClass } from "./Form.tsx";
import { ProjectTree } from "./ProjectTree.tsx";
import { SearchPalette } from "./SearchPalette.tsx";

const LiveContext = createContext<ReturnType<typeof useLive>>({ view: null, connected: false, loadEarlier: async () => false });
export const useLiveView = () => useContext(LiveContext);

const SearchContext = createContext<() => void>(() => {});
/** Opens the task search palette. */
export const useOpenSearch = () => useContext(SearchContext);

// Apple platforms name the shortcut with Command; the rest with Ctrl. Safari has no userAgentData, and iPadOS reports MacIntel.
const platform = typeof navigator === "undefined" ? "" : ((navigator as { userAgentData?: { platform: string } }).userAgentData?.platform ?? navigator.platform);
const SEARCH_KEY = ["mac", "iphone", "ipad", "ios"].some((p) => platform.toLowerCase().startsWith(p)) ? "⌘K" : "Ctrl K";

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

/** Search in a top-level page's header on narrow screens, where the rail and its Search entry are hidden. */
export function SearchButton() {
  const open = useOpenSearch();
  return (
    <button type="button" onClick={open} aria-label="Search" className={cn(iconClass("lg"), "text-ink-2 md:hidden")}>
      <Search size={18} strokeWidth={1.75} aria-hidden />
    </button>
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
  const signOut = useMutation({ mutationFn: api.logout, onSuccess: () => qc.setQueryData(["auth"], { signedIn: false, firstLogin: false }) });
  return (
    <div className={className}>
      <button type="button" onClick={() => signOut.mutate()} className="press flex h-[var(--row)] w-full items-center gap-2 rounded-1 px-3 text-3 text-ink-2">
        <LogOut size={16} strokeWidth={1.75} aria-hidden /> Sign out
      </button>
      <FormError error={signOut.error} className="px-3" />
    </div>
  );
}

/** `rail` and `bar` say where a destination shows. */
type Destination = { to: string; label: string; icon: LucideIcon; rail?: boolean; bar?: boolean };
const DESTINATIONS: Destination[] = [
  { to: "/", label: "Home", icon: House, rail: true, bar: true },
  { to: "/tasks", label: "Tasks", icon: ListTodo, rail: true, bar: true },
  { to: "/scheduled", label: "Scheduled", icon: CalendarClock, rail: true, bar: true },
  { to: "/files", label: "Files", icon: Folder, rail: true, bar: true },
  { to: "/settings", label: "Settings", icon: Settings, bar: true },
];

/** How many things wait for a decision, beside Home; this device's notifications for tasks that no longer wait close. */
function Waiting() {
  const needs = useNeeds();
  const n = needs.data?.tasks.reduce((sum, t) => sum + t.count, 0) ?? 0;
  const key = needs.data?.tasks.map((t) => t.taskId).join(",");
  useEffect(() => {
    if (key !== undefined) void closeStale(new Set(key ? key.split(",") : [])).catch(() => {});
  }, [key]);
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
function BottomBar() {
  const shown = DESTINATIONS.filter((d) => d.bar);
  const cell = "press relative flex h-14 flex-col items-center justify-center gap-0.5 text-1";
  return (
    <nav
      aria-label="Main"
      style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}
      className={cn("inset-x-0 bottom-0 z-30 grid border-t border-rule bg-paper-sunk pb-[env(safe-area-inset-bottom)]", "fixed md:hidden")}
    >
      {shown.map(({ to, label, icon: Icon }) => (
        <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) => cn(cell, isActive ? "text-ink" : "text-ink-3")}>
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
  // A deleted task has no stream; the page says so instead of reconnecting forever.
  const gone = useTaskGone(taskId);
  // A task page streams its task; every page streams the changes that refresh its lists.
  const live = useLive(gone ? null : taskId);
  useEffect(() => {
    if (taskId) void closeRun(taskId).catch(() => {});
  }, [taskId]);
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
            {/* A task page fills the screen below the Reconnecting line, so the composer stays in view. */}
            <main className={cn("min-w-0 flex-1", taskId ? "flex h-dvh flex-col" : "max-md:pb-[calc(3.5rem+env(safe-area-inset-bottom))]")}>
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
