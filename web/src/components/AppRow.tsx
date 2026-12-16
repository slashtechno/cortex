// An app under Tasks: its name, owner, address and state, with Open, Stop or Start, Delete and its log; in select mode, a checkbox instead.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cn } from "../lib/cn.ts";
import { ChevronRight, ExternalLink, Play, Square, TriangleAlert } from "lucide-react";
import type { AppState, AppSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { duration, count } from "../lib/format.ts";
import type { Selection } from "../lib/selection.ts";
import { StatusGlyph, type State } from "./Status.tsx";
import { Disclosure } from "./ToolLine.tsx";
import { Confirm } from "./Confirm.tsx";
import { Button, Checkbox, LinkButton, errorText } from "./Form.tsx";
import { JobLogTail } from "./JobLog.tsx";
import { useToast } from "./Toaster.tsx";
import { MiddleTruncate } from "./MiddleTruncate.tsx";

const STATE: Record<AppState, State> = { running: "running", restarting: "running", stopped: "idle" };
const WORD: Record<AppState, string> = { running: "Running", restarting: "Restarting", stopped: "Stopped" };

/** The address a port opens at, as a link, or why there is none from here. */
export function AppAddress({ url, className }: { url: string | null; className?: string }) {
  if (!url) return <span className={cn("text-2 text-ink-3", className)}>No address from here.</span>;
  return (
    <a href={url} target="_blank" rel="noreferrer" className={cn("truncate font-mono text-1 text-ink-2 underline-offset-2 hover:underline", className)}>
      {url}
    </a>
  );
}

export function AppRow({ app, now, path, initiallyOpen = false, selection = null }: { app: AppSummary; now: number; path: string; initiallyOpen?: boolean; selection?: Selection | null }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(initiallyOpen);
  const action = useMutation({
    mutationFn: async ({ fn }: { label: string; fn: () => Promise<unknown> }) => {
      await fn();
      await qc.invalidateQueries({ queryKey: ["apps"] });
    },
    onError: (e, { label }) => toast.add({ title: `${label} failed`, description: errorText(e), type: "error" }),
  });
  const busy = action.isPending ? action.variables.label : null;
  const [deleting, setDeleting] = useState(false);
  const live = app.state === "running" || app.state === "restarting";

  const act = (label: string, fn: () => Promise<unknown>) => action.mutate({ label, fn });

  return (
    <li id={app.id} className={cn("scroll-mt-16 border-b border-rule py-2", selection?.has(app.id) && "bg-ink-wash")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {selection && <Checkbox label={`Select ${app.name}`} checked={selection.has(app.id)} onChange={() => selection.toggle(app.id)} />}
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="press -mx-1.5 flex min-w-0 flex-1 basis-64 items-center gap-2 rounded-1 px-1.5 py-1 text-left">
          <ChevronRight size={14} strokeWidth={1.75} aria-hidden className={cn("shrink-0 text-ink-3 transition-transform duration-[var(--dur-fast)] ease-[var(--ease-out)]", open && "rotate-90")} />
          <StatusGlyph state={STATE[app.state]} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-3 text-ink">
              {app.name} <span className="font-mono text-1 text-ink-3">:{app.port}</span>
            </span>
            <MiddleTruncate text={path} className="font-mono text-1 text-ink-3" />
          </span>
        </button>
        <span className="font-mono text-1 text-ink-3 tabular-nums">
          {WORD[app.state]}
          {live && ` · up ${duration(now - app.startedAt)}`}
          {app.restarts > 0 && ` · ${count(app.restarts, "restart")}`}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 pl-6">
        <AppAddress url={app.url} className="min-w-0 flex-1 basis-48" />
        {!selection && live && app.url && (
          <LinkButton variant="primary" className="h-8 px-3 text-2" href={app.url}>
            <ExternalLink size={14} strokeWidth={1.75} aria-hidden /> Open
          </LinkButton>
        )}
        {selection ? null : live ? (
          <Button variant="quiet" className="h-8 text-2" disabled={busy !== null} onClick={() => act("Stop", () => api.stopApp(app.id))}>
            <Square size={14} strokeWidth={1.75} aria-hidden /> {busy === "Stop" ? "Stopping" : "Stop"}
          </Button>
        ) : (
          <Button variant="outline" className="h-8 text-2" disabled={busy !== null} onClick={() => act("Start", () => api.startApp(app.id))}>
            <Play size={14} strokeWidth={1.75} aria-hidden /> {busy === "Start" ? "Starting" : "Start"}
          </Button>
        )}
        {!selection && (
          <Button variant="danger" className="h-8 text-2" disabled={busy !== null} onClick={() => setDeleting(true)}>
            Delete
          </Button>
        )}
      </div>
      {live && app.listening === false && (
        <p className="mt-1 flex items-center gap-1.5 pl-6 text-2 text-signal-ink">
          <TriangleAlert size={14} strokeWidth={1.75} aria-hidden /> Nothing listens on port {app.port} on 0.0.0.0, so the app does not answer.
        </p>
      )}
      <Disclosure open={open} id={`${app.id}-log`}>
        <div className="pb-1 pl-6">
          <p className="font-mono text-1 break-words whitespace-pre-wrap text-ink-3">{app.command}</p>
          {open && <JobLogTail id={app.id} running={live} />}
        </div>
      </Disclosure>
      <Confirm
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${app.name}?`}
        path={path}
        detail={live ? "It stops. Its files stay." : "Its files stay."}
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
