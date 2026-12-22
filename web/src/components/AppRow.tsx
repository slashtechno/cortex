// An app under Tasks: its name, port and state, Open, and a menu with Stop or Start and Delete; its address, command and log fold out below. In select mode, a checkbox instead.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Circle, CirclePlay, CircleStop, ExternalLink, LoaderCircle, Play, Trash2 } from "lucide-react";
import type { AppState, AppSummary } from "@cortex/shared";
import { Words } from "./CopyButton.tsx";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { duration, count } from "../lib/format.ts";
import type { Selection } from "../lib/selection.ts";
import { Chevron, Disclosure } from "./Fold.tsx";
import { Confirm } from "./Confirm.tsx";
import { Checkbox, LinkButton, Warning, errorText } from "./Form.tsx";
import { JobLogTail } from "./JobLog.tsx";
import { MenuButton, MenuItem, MenuSeparator, menuDanger, menuItem } from "./Menu.tsx";
import { MiddleTruncate } from "./MiddleTruncate.tsx";
import { RowText } from "./RowLink.tsx";
import { selectedRow } from "./SelectionBar.tsx";
import { useToast } from "./Toaster.tsx";

const STATE = {
  running: { word: "Running", icon: CirclePlay, look: "text-ok" },
  restarting: { word: "Restarting", icon: LoaderCircle, look: "motion-safe:animate-spin" },
  stopped: { word: "Stopped", icon: Circle, look: "text-ink-3" },
} satisfies Record<AppState, unknown>;

/** The address a port opens at, as a link, or why there is none from here. */
export function AppAddress({ url, className }: { url: string | null; className?: string }) {
  if (!url) return <span className={cn("text-2 text-ink-3", className)}>No address from here.</span>;
  return (
    <a href={url} target="_blank" rel="noreferrer" className={cn("truncate font-mono text-1 text-ink-2 underline-offset-2 hover:underline", className)}>
      {url}
    </a>
  );
}

/** `path`: the project and task the app belongs to. */
export function AppRow({ app, path, initiallyOpen = false, selection = null }: { app: AppSummary; path: string; initiallyOpen?: boolean; selection?: Selection | null }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(initiallyOpen);
  const [deleting, setDeleting] = useState(false);
  const live = app.state !== "stopped";
  const toggle = useMutation({
    mutationFn: async (stop: boolean) => {
      await (stop ? api.stopApp(app.id) : api.startApp(app.id));
      await qc.invalidateQueries({ queryKey: ["apps"] });
    },
    onError: (e, stop) => toast.add({ title: `${stop ? "Stop" : "Start"} failed`, description: errorText(e), type: "error" }),
  });
  const { word, icon: Icon, look } = STATE[app.state];
  const state = [word, live && `up ${duration(Date.now() - app.startedAt)}`, app.restarts > 0 && count(app.restarts, "restart")].filter(Boolean).join(" · ");
  const owned = `${path} / ${app.name}`;

  return (
    <li id={app.id} className={cn("scroll-mt-16 border-b border-rule py-0.5", selection?.has(app.id) && selectedRow)}>
      <div className="flex items-center gap-2">
        {selection && <Checkbox label={`Select ${app.name}`} checked={selection.has(app.id)} onChange={() => selection.toggle(app.id)} />}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${app.id}-log`}
          onClick={() => setOpen(!open)}
          className="press -ml-1.5 flex min-h-[var(--row)] min-w-0 flex-1 items-center gap-2 rounded-1 px-1.5 py-1 text-left"
        >
          <Icon size={16} strokeWidth={1.75} aria-hidden className={cn("shrink-0", look)} />
          <RowText
            title={
              <>
                {app.name} <span className="font-mono text-1 text-ink-3">:{app.port}</span>
              </>
            }
            detail={toggle.isPending ? (toggle.variables ? "Stopping" : "Starting") : state}
          />
          <Chevron open={open} className="text-ink-3" />
        </button>
        {!selection && live && app.url && (
          <LinkButton size="sm" href={app.url}>
            <ExternalLink size={14} strokeWidth={1.75} aria-hidden /> Open
          </LinkButton>
        )}
        {!selection && (
          <MenuButton label={`${app.name} menu`}>
            <MenuItem className={menuItem} disabled={toggle.isPending} onClick={() => toggle.mutate(live)}>
              {live ? <CircleStop size={16} strokeWidth={1.75} aria-hidden /> : <Play size={16} strokeWidth={1.75} aria-hidden />} {live ? "Stop" : "Start"}
            </MenuItem>
            <MenuSeparator />
            <MenuItem className={menuDanger} onClick={() => setDeleting(true)}>
              <Trash2 size={16} strokeWidth={1.75} aria-hidden /> Delete
            </MenuItem>
          </MenuButton>
        )}
      </div>
      {live && app.listening === false && <Warning className="mt-0 mb-2 ml-6">Nothing listens on port {app.port} on 0.0.0.0, so the app does not answer.</Warning>}
      <Disclosure open={open} id={`${app.id}-log`}>
        <div className="grid gap-1 pb-2 pl-6">
          <MiddleTruncate text={owned} className="font-mono text-1 text-ink-3" />
          <AppAddress url={app.url} />
          <p className="font-mono text-1 break-words whitespace-pre-wrap text-ink-3">
            <Words>{app.command}</Words>
          </p>
          {open && <JobLogTail id={app.id} running={live} />}
        </div>
      </Disclosure>
      <Confirm
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete app"
        path={owned}
        detail={live ? "It stops. Its files stay." : "Its files stay."}
        action="Delete"
        onConfirm={async () => {
          await api.deleteApp(app.id);
          await qc.invalidateQueries({ queryKey: ["apps"] });
          await qc.invalidateQueries({ queryKey: ["activity"] });
        }}
      />
    </li>
  );
}
