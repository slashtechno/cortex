// Scheduled runs as rows: each one's schedule, next run, last result and source, with Pause, Run now, Edit and Delete.
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, Pause, Pencil, Play, RotateCw, Trash2 } from "lucide-react";
import type { ScheduleSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { ago } from "../lib/format.ts";
import { clock } from "../lib/time.ts";
import { errorText } from "./Form.tsx";
import { Confirm } from "./Confirm.tsx";
import { Empty, SectionTitle } from "./Page.tsx";
import { MenuButton, MenuItem, MenuSeparator, menuDanger, menuItem } from "./Menu.tsx";
import { useToast } from "./Toaster.tsx";

/** Where a run goes: a follow-up's task, Home for a watch with nothing to do, else a new task each time. */
const to = (w: ScheduleSummary) => (w.targetTaskId ? (w.targetTaskTitle ?? "Its task") : w.source && !w.instruction ? "Home" : "A new task each time, posted to Home");
const LAST: Record<NonNullable<ScheduleSummary["lastStatus"]>, string> = { surfaced: "Matched", quiet: "Nothing new", ran: "Ran", failed: "Failed" };

function source(w: ScheduleSummary): string | null {
  if (!w.source) return null;
  return w.source.tool === "web_fetch" ? String(w.source.args.url ?? "") : w.source.tool;
}

function ScheduleRow({ w, onEdit }: { w: ScheduleSummary; onEdit: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["schedules"] });
  const failed = (title: string) => (e: unknown) => toast.add({ title, description: errorText(e), type: "error" });
  const src = source(w);
  // A post's header links here by id.
  const linked = useLocation().hash === `#${w.id}`;
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (linked) row.current?.scrollIntoView({ block: "center" });
  }, [linked]);
  return (
    <li ref={row} id={w.id} className={cn("border-b border-rule py-3", linked && "bg-ink-wash")}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-mono text-1 text-ink-3">
            {w.kind}
            {w.createdBy === "agent" && w.originTaskTitle ? ` · from ${w.originTaskTitle}` : ""}
          </p>
          <p className="truncate text-3 font-medium text-ink">{w.title}</p>
        </div>
        <MenuButton label={`${w.title} menu`}>
          <MenuItem className={menuItem} onClick={() => void api.updateSchedule(w.id, { enabled: !w.enabled }).then(refresh, failed("Could not change it"))}>
            {w.enabled ? <Pause size={16} strokeWidth={1.75} aria-hidden /> : <Play size={16} strokeWidth={1.75} aria-hidden />} {w.enabled ? "Pause" : "Resume"}
          </MenuItem>
          <MenuItem className={menuItem} onClick={() => void api.runSchedule(w.id).then(() => (refresh(), toast.add({ title: `Ran ${w.title}` })), failed("Run failed"))}>
            <RotateCw size={16} strokeWidth={1.75} aria-hidden /> Run now
          </MenuItem>
          <MenuItem className={menuItem} onClick={onEdit}>
            <Pencil size={16} strokeWidth={1.75} aria-hidden /> Edit
          </MenuItem>
          <MenuSeparator />
          <MenuItem className={menuDanger} onClick={() => setConfirm(true)}>
            <Trash2 size={16} strokeWidth={1.75} aria-hidden /> Delete
          </MenuItem>
        </MenuButton>
      </div>
      <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-2">
        <dt className="text-ink-3">When</dt>
        <dd className="text-ink-2">{w.timingText}</dd>
        <dt className="text-ink-3">Next</dt>
        <dd className="font-mono text-1 leading-5 text-ink-2 tabular-nums">{w.enabled && w.nextAt ? clock(w.nextAt) : w.enabled ? "Done" : "Paused"}</dd>
        {w.lastAt && (
          <>
            <dt className="text-ink-3">Last</dt>
            <dd className={w.lastStatus === "failed" ? "text-fail" : "text-ink-2"}>
              {w.lastStatus ? LAST[w.lastStatus] : ""} {ago(w.lastAt)}
              {w.lastResult && <span className="block break-words text-ink-3">{w.lastResult}</span>}
            </dd>
          </>
        )}
        {src && (
          <>
            <dt className="text-ink-3">Source</dt>
            <dd className="truncate font-mono text-1 leading-5 text-ink-2" title={src}>
              {src}
            </dd>
          </>
        )}
        <dt className="text-ink-3">To</dt>
        <dd className="flex items-center gap-1.5 text-ink-2">
          {to(w)}
          {!w.targetTaskId && (w.notify ? <Bell size={12} strokeWidth={1.75} aria-label="Notifies" /> : <BellOff size={12} strokeWidth={1.75} aria-label="No notifications" />)}
        </dd>
      </dl>
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete ${w.kind}`}
        path={w.title}
        detail={
          w.targetTaskId ? "Stops it for good. Its task stays." : w.kind === "routine" || w.instruction ? "Stops it for good. Its tasks and posts stay." : "Stops it for good. Its posts stay on Home."
        }
        action="Delete"
        onConfirm={async () => {
          await api.deleteSchedule(w.id);
          await refresh();
        }}
      />
    </li>
  );
}

export function ScheduleList({ onEdit }: { onEdit: (w: ScheduleSummary) => void }) {
  const schedules = useQuery({ queryKey: ["schedules"], queryFn: api.schedules });
  const list = schedules.data ?? [];
  const on = list.filter((w) => w.enabled);
  const off = list.filter((w) => !w.enabled);
  return (
    <>
      {schedules.error && (
        <p role="alert" className="text-2 text-fail">
          {schedules.error.message}
        </p>
      )}
      {schedules.data && !list.length && <Empty title="Nothing scheduled" detail="Set a routine or a watch here, or a follow-up from a task's menu." />}
      {!!on.length && (
        <ul aria-label="Active">
          {on.map((w) => (
            <ScheduleRow key={w.id} w={w} onEdit={() => onEdit(w)} />
          ))}
        </ul>
      )}
      {!!off.length && (
        <>
          <SectionTitle>paused</SectionTitle>
          <ul aria-label="Paused">
            {off.map((w) => (
              <ScheduleRow key={w.id} w={w} onEdit={() => onEdit(w)} />
            ))}
          </ul>
        </>
      )}
    </>
  );
}
