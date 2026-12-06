// An app in Activity: its name, owner, URL and state, with Open, Stop or Start, Extend, Delete and its log.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "../lib/cn.ts";
import { ChevronRight, ExternalLink, Play, Square, TriangleAlert } from "lucide-react";
import type { AppState, AppSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { ago, duration } from "../lib/format.ts";
import { StatusGlyph, type State } from "./Status.tsx";
import { Disclosure } from "./ToolLine.tsx";
import { Confirm } from "./Confirm.tsx";
import { Button } from "./Form.tsx";
import { JobLogTail } from "./JobLog.tsx";
import { useToast } from "./Toaster.tsx";

const STATE: Record<AppState, State> = { running: "running", restarting: "running", stopped: "idle", expired: "idle" };
const WORD: Record<AppState, string> = { running: "Running", restarting: "Restarting", stopped: "Stopped", expired: "Expired" };
const DAY = 86_400_000;

/** Opens the app in a new tab. The tab opens before the request so a popup blocker allows it. */
export async function openApp(id: string) {
  const w = window.open("", "_blank");
  try {
    const { url } = await api.openApp(id);
    if (!w) return void window.location.assign(url);
    w.opener = null;
    w.location.href = url;
  } catch (e) {
    w?.close();
    throw e;
  }
}

export function AppRow({ app, now, path, initiallyOpen = false }: { app: AppSummary; now: number; path: string; initiallyOpen?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(initiallyOpen);
  const [busy, setBusy] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const live = app.state === "running" || app.state === "restarting";

  async function act(label: string, fn: () => Promise<unknown>) {
    setBusy(label);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ["apps"] });
    } catch (e) {
      toast.add({ title: `${label} failed`, description: e instanceof Error ? e.message : String(e), type: "error" });
    } finally {
      setBusy(null);
    }
  }

  const left = app.expiresAt ? app.expiresAt - now : null;
  return (
    <li id={app.id} className="scroll-mt-16 border-b border-rule py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="press -mx-1.5 flex min-w-0 flex-1 basis-64 items-center gap-2 rounded-1 px-1.5 py-1 text-left">
          <ChevronRight size={14} strokeWidth={1.75} aria-hidden className={cn("shrink-0 text-ink-3 transition-transform duration-[var(--dur-fast)] ease-[var(--ease-out)]", open && "rotate-90")} />
          <StatusGlyph state={STATE[app.state]} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-3 text-ink">
              {app.name} <span className="font-mono text-1 text-ink-3">:{app.port}</span>
            </span>
            <span className="block truncate font-mono text-1 text-ink-3">{path}</span>
          </span>
        </button>
        <span className="font-mono text-1 text-ink-3 tabular-nums">
          {WORD[app.state]}
          {live && ` · up ${duration(now - app.startedAt)}`}
          {app.restarts > 0 && ` · ${app.restarts} ${app.restarts === 1 ? "restart" : "restarts"}`}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 pl-6">
        {app.url ? (
          <span className="min-w-0 flex-1 basis-48 truncate font-mono text-1 text-ink-2">{app.url}</span>
        ) : (
          <span className="min-w-0 flex-1 basis-48 text-2 text-ink-3">No app address from here. Set an app URL pattern in Settings, Access.</span>
        )}
        {live && app.url && (
          <Button variant="primary" className="h-8 px-3 text-2" disabled={busy !== null} onClick={() => act("Open", () => openApp(app.id))}>
            <ExternalLink size={14} strokeWidth={1.75} aria-hidden /> Open
          </Button>
        )}
        {live ? (
          <Button variant="quiet" className="h-8 text-2" disabled={busy !== null} onClick={() => act("Stop", () => api.stopApp(app.id))}>
            <Square size={14} strokeWidth={1.75} aria-hidden /> {busy === "Stop" ? "Stopping" : "Stop"}
          </Button>
        ) : (
          <Button variant="outline" className="h-8 text-2" disabled={busy !== null} onClick={() => act("Start", () => api.startApp(app.id))}>
            <Play size={14} strokeWidth={1.75} aria-hidden /> {busy === "Start" ? "Starting" : "Start"}
          </Button>
        )}
        {live && (
          <Button variant="quiet" className="h-8 text-2" disabled={busy !== null} onClick={() => act("Extend", () => api.extendApp(app.id))}>
            Extend
          </Button>
        )}
        <Button variant="danger" className="h-8 text-2" disabled={busy !== null} onClick={() => setDeleting(true)}>
          Delete
        </Button>
      </div>
      {live && left !== null && (
        <p className={cn("mt-1 pl-6 font-mono text-1 tabular-nums", left < DAY ? "text-signal-ink" : "text-ink-3")}>
          {left < DAY && <TriangleAlert size={12} strokeWidth={1.75} aria-hidden className="mr-1 inline align-[-1px]" />}
          stops {ago(app.expiresAt!, now)}
        </p>
      )}
      {live && app.listening === false && (
        <p className="mt-1 flex items-center gap-1.5 pl-6 text-2 text-signal-ink">
          <TriangleAlert size={14} strokeWidth={1.75} aria-hidden /> Nothing listens on port {app.port} on 0.0.0.0, so the app does not answer.
        </p>
      )}
      <Disclosure open={open} id={`${app.id}-log`}>
        <div className="pb-1 pl-6">
          <p className="truncate font-mono text-1 text-ink-3">{app.command}</p>
          {open && <JobLogTail id={app.id} running={live} />}
        </div>
      </Disclosure>
      <Confirm
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${app.name}?`}
        path={path}
        detail="The app stops, its address stops working and browsers signed in to it are signed out. Its files stay in the task's folder."
        action="Delete app"
        onConfirm={async () => {
          await api.deleteApp(app.id);
          await qc.invalidateQueries({ queryKey: ["apps"] });
          await qc.invalidateQueries({ queryKey: ["activity"] });
        }}
      />
    </li>
  );
}
