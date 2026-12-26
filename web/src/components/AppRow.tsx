// An app under Tasks: its name, port and state, Open, and a menu with Stop or Start, Files, Move to and Delete; its address, command and log fold out below. In select mode, a checkbox instead.
import { useState } from "react";
import { Link, type To } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Circle, CirclePlay, CircleStop, ExternalLink, Folder, FolderInput, LoaderCircle, MessageSquareText, Play, Trash2 } from "lucide-react";
import type { AppState, AppSummary } from "@cortex/shared";
import { Words } from "./CopyButton.tsx";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { duration, count } from "../lib/format.ts";
import { useNow } from "../lib/hooks.ts";
import { useProjects } from "../lib/ownership.ts";
import type { Selection } from "../lib/selection.ts";
import { callLink } from "../lib/threadScroll.ts";
import { Chevron, Disclosure } from "./Fold.tsx";
import { Confirm } from "./Confirm.tsx";
import { LinkButton, Warning } from "./Form.tsx";
import { JobLogTail } from "./JobLog.tsx";
import { MenuButton, MenuItem, MenuSeparator, menuDanger, menuItem } from "./Menu.tsx";
import { MoveDialog } from "./MoveDialog.tsx";
import { MiddleTruncate } from "./MiddleTruncate.tsx";
import { RowText } from "./RowLink.tsx";
import { SelectBox, selectedRow } from "./SelectionBar.tsx";
import { useToast } from "./Toaster.tsx";

const STATE = {
  running: { word: "Running", icon: CirclePlay, look: "text-ok" },
  restarting: { word: "Restarting", icon: LoaderCircle, look: "motion-safe:animate-spin" },
  stopped: { word: "Stopped", icon: Circle, look: "text-ink-3" },
} satisfies Record<AppState, unknown>;

/** `path`: the project and task the app belongs to. `from`: where it was started. */
export function AppRow({ app, path, from = callLink(app.taskId, app.id), selection }: { app: AppSummary; path: string; from?: To; selection?: Selection }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<"move" | "delete" | null>(null);
  const close = (o: boolean) => !o && setDialog(null);
  const canMove = (useProjects().data?.length ?? 0) > 1;
  const live = app.state !== "stopped";
  const now = useNow(live);
  const toggle = useMutation({
    mutationFn: async (stop: boolean) => {
      await (stop ? api.stopApp(app.id) : api.startApp(app.id));
      await qc.invalidateQueries({ queryKey: ["apps"] });
    },
    onError: (e, stop) => toast.failed(stop ? "Stop failed" : "Start failed")(e),
  });
  const { word, icon: Icon, look } = STATE[app.state];
  const state = [word, live && `up ${duration(now - app.startedAt)}`, app.restarts > 0 && count(app.restarts, "restart")].filter(Boolean).join(" · ");
  const owned = `${path} / ${app.name}`;

  return (
    <li className={cn("border-b border-rule py-0.5", selection?.has(app.id) && selectedRow)}>
      <div className="flex items-center gap-2">
        {selection && <SelectBox selection={selection} id={app.id} name={app.name} />}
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
        {!selection?.on && live && app.url && (
          <LinkButton size="sm" href={app.url}>
            <ExternalLink size={14} strokeWidth={1.75} aria-hidden /> Open
          </LinkButton>
        )}
        {!selection?.on && (
          <MenuButton label={`${app.name} menu`}>
            <MenuItem className={menuItem} disabled={toggle.isPending} onClick={() => toggle.mutate(live)}>
              {live ? <CircleStop size={16} strokeWidth={1.75} aria-hidden /> : <Play size={16} strokeWidth={1.75} aria-hidden />} {live ? "Stop" : "Start"}
            </MenuItem>
            {app.taskId && (
              <MenuItem className={menuItem} render={<Link to={from} />}>
                <MessageSquareText size={16} strokeWidth={1.75} aria-hidden /> Show in conversation
              </MenuItem>
            )}
            <MenuItem className={menuItem} render={<Link to={`/files?open=${encodeURIComponent(app.folder)}`} />}>
              <Folder size={16} strokeWidth={1.75} aria-hidden /> Files
            </MenuItem>
            {canMove && (
              <MenuItem className={menuItem} onClick={() => setDialog("move")}>
                <FolderInput size={16} strokeWidth={1.75} aria-hidden /> Move to
              </MenuItem>
            )}
            <MenuSeparator />
            <MenuItem className={menuDanger} onClick={() => setDialog("delete")}>
              <Trash2 size={16} strokeWidth={1.75} aria-hidden /> Delete
            </MenuItem>
          </MenuButton>
        )}
      </div>
      {live && app.listening === false && <Warning className="mt-0 mb-2 ml-6">Nothing listens on port {app.port} on 0.0.0.0, so the app does not answer.</Warning>}
      <Disclosure open={open} id={`${app.id}-log`}>
        <div className="grid gap-1 pb-2 pl-6">
          <MiddleTruncate text={owned} className="font-mono text-1 text-ink-3" />
          {app.url ? (
            <a href={app.url} target="_blank" rel="noreferrer" className="truncate font-mono text-1 text-ink-2 underline-offset-2 hover:underline">
              {app.url}
            </a>
          ) : (
            <span className="text-2 text-ink-3">No address from here.</span>
          )}
          <p className="font-mono text-1 break-words whitespace-pre-wrap text-ink-3">
            <Words>{app.command}</Words>
          </p>
          {open && <JobLogTail id={app.id} running={live} />}
        </div>
      </Disclosure>
      <MoveDialog noun="app" items={[app]} open={dialog === "move"} onOpenChange={close} />
      <Confirm
        open={dialog === "delete"}
        onOpenChange={close}
        title="Delete app"
        path={owned}
        detail={live ? "It stops, and its folder moves to Trash." : "Its folder moves to Trash."}
        action="Delete"
        onConfirm={async () => {
          await api.deleteApp(app.id);
          await qc.invalidateQueries({ queryKey: ["apps"] });
        }}
      />
    </li>
  );
}
