// Scheduled runs as rows by state (suggested, active, done, paused): each one's instruction, schedule, mode, next run, last result and source, with Start, Pause, Run now, Edit and Delete, one at a time or selected together.
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, Pause, Pencil, Play, RotateCw, Trash2 } from "lucide-react";
import { scheduleState, type ScheduleBulkAction, type ScheduleState, type ScheduleSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { ago, count } from "../lib/format.ts";
import { useSelection, type Selection } from "../lib/selection.ts";
import { clock, useZone } from "../lib/time.ts";
import { Button, Checkbox, errorText, FormError } from "./Form.tsx";
import { SelectionBar } from "./SelectionBar.tsx";
import { Confirm } from "./Confirm.tsx";
import { Empty, Loading, SectionTitle } from "./Page.tsx";
import { MenuButton, MenuItem, MenuSeparator, menuDanger, menuItem } from "./Menu.tsx";
import { useToast } from "./Toaster.tsx";

/** Where a run goes: the task a one-off continues, else a new task each time. */
const to = (w: ScheduleSummary) => (w.targetTaskId ? (w.targetTaskTitle ?? "Its task") : "A new task each time, on Home");
const LAST: Record<NonNullable<ScheduleSummary["lastStatus"]>, string> = { surfaced: "Matched", quiet: "Nothing new", ran: "Ran", failed: "Failed" };

function source(w: ScheduleSummary): string | null {
  if (!w.source) return null;
  return w.source.tool === "web_fetch" ? String(w.source.args.url ?? "") : w.source.tool;
}

/** The task the last run's result is in: its own, or the task a one-off continued. */
const resultLink = (w: ScheduleSummary): string | null => {
  const id = w.lastTaskId ?? (w.lastAt ? w.targetTaskId : null);
  return id ? `/t/${id}` : null;
};

function ScheduleRow({ w, onEdit, selection }: { w: ScheduleSummary; onEdit: () => void; selection: Selection | null }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  // Needs you counts suggested and failing schedules.
  const refresh = () => Promise.all(["schedules", "needs"].map((key) => qc.invalidateQueries({ queryKey: [key] })));
  const failed = (title: string) => (e: unknown) => toast.add({ title, description: errorText(e), type: "error" });
  const src = source(w);
  const zone = useZone();
  // Needs you links a failing schedule here by id.
  const linked = useLocation().hash === `#${w.id}`;
  const suggested = scheduleState(w) === "suggested";
  const start = () => void api.updateSchedule(w.id, { enabled: true }).then(refresh, failed("Could not start it"));
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (linked) row.current?.scrollIntoView({ block: "center" });
  }, [linked]);
  return (
    <li ref={row} id={w.id} className={cn("border-b border-rule py-3", (linked || selection?.has(w.id)) && "bg-ink-wash")}>
      <div className="flex items-start gap-2">
        {selection && <Checkbox className="mt-0.5" label={`Select ${w.title}`} checked={selection.has(w.id)} onChange={() => selection.toggle(w.id)} />}
        <div className="min-w-0 flex-1">
          <p className="truncate text-3 font-medium text-ink">{w.title}</p>
          {w.createdBy === "agent" && w.originTaskTitle && <p className="truncate text-2 text-ink-3">From {w.originTaskTitle}</p>}
        </div>
        {!selection && suggested && (
          <Button variant="outline" onClick={start}>
            <Play size={14} strokeWidth={1.75} aria-hidden /> Start
          </Button>
        )}
        {!selection && (
          <MenuButton label={`${w.title} menu`}>
            <MenuItem className={menuItem} onClick={() => void api.updateSchedule(w.id, { enabled: !w.enabled }).then(refresh, failed("Could not change it"))}>
              {w.enabled ? <Pause size={16} strokeWidth={1.75} aria-hidden /> : <Play size={16} strokeWidth={1.75} aria-hidden />} {w.enabled ? "Pause" : suggested ? "Start" : "Resume"}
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
        )}
      </div>
      <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-2">
        {w.instruction && (
          <>
            <dt className="text-ink-3">Does</dt>
            <dd className={cn("break-words text-ink-2", !suggested && "line-clamp-2")} title={w.instruction}>
              {w.instruction}
            </dd>
          </>
        )}
        <dt className="text-ink-3">When</dt>
        <dd className="text-ink-2">{w.timingText}</dd>
        {/* A paused or finished one says so by its section. */}
        {w.enabled && w.nextAt && (
          <>
            <dt className="text-ink-3">Next</dt>
            <dd className="font-mono text-1 leading-5 text-ink-2 tabular-nums">{clock(w.nextAt, zone)}</dd>
          </>
        )}
        {w.lastAt && (
          <>
            <dt className="text-ink-3">Last</dt>
            <dd className={w.lastStatus === "failed" ? "text-fail" : "text-ink-2"}>
              {w.lastStatus ? LAST[w.lastStatus] : ""} {ago(w.lastAt)}
              {resultLink(w) && (
                <Link to={resultLink(w)!} className="ml-2 text-ink-2 underline underline-offset-2">
                  Open
                </Link>
              )}
              {!w.targetTaskId && (
                <Link to={`/tasks?schedule=${w.id}`} className="ml-2 text-ink-2 underline underline-offset-2">
                  All runs
                </Link>
              )}
              {w.lastResult && (
                <span title={w.lastResult} className="line-clamp-3 break-words text-ink-3">
                  {w.lastResult}
                </span>
              )}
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
        {!w.targetTaskId && (
          <>
            <dt className="text-ink-3">Mode</dt>
            <dd className="text-ink-2">{w.mode === "auto" ? "Auto" : "Strict"}</dd>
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
        title="Delete schedule"
        path={w.title}
        detail={w.targetTaskId ? "Stops it for good. Its task stays." : "Stops it for good. Its tasks stay."}
        action="Delete"
        onConfirm={async () => {
          await api.deleteSchedule(w.id);
          await refresh();
        }}
      />
    </li>
  );
}

const SECTIONS: { state: ScheduleState; title: string }[] = [
  { state: "suggested", title: "Suggested" },
  { state: "active", title: "Active" },
  { state: "done", title: "Done" },
  { state: "paused", title: "Paused" },
];

/** Pauses every active schedule at once; each resumes on its own. */
function PauseAll({ active }: { active: ScheduleSummary[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const pause = useMutation({
    mutationFn: () =>
      api.bulkSchedules(
        "pause",
        active.map((w) => w.id),
      ),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["schedules"] });
      toast.add({ title: `Paused ${count(r.count, "schedule")}` });
    },
    onError: (e) => toast.add({ title: "Could not pause them", description: errorText(e), type: "error" }),
  });
  return (
    <Button variant="quiet" onClick={() => pause.mutate()} disabled={pause.isPending}>
      <Pause size={16} strokeWidth={1.75} aria-hidden /> Pause all
    </Button>
  );
}

/** Pause, Resume and Delete for the selected rows; Delete confirms with the count. */
function BulkActions({ picked, onDone }: { picked: ScheduleSummary[]; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  // Pause acts on active rows and Resume on paused or suggested ones, so a finished one-off is never started again.
  const target: Record<ScheduleBulkAction, ScheduleState[] | null> = { pause: ["active"], resume: ["paused", "suggested"], delete: null };
  const run = async (action: ScheduleBulkAction) => {
    const ids = picked.filter((w) => !target[action] || target[action].includes(scheduleState(w))).map((w) => w.id);
    const r = await api.bulkSchedules(action, ids);
    await Promise.all(["schedules", "needs"].map((key) => qc.invalidateQueries({ queryKey: [key] })));
    toast.add({ title: `${action === "delete" ? "Deleted" : action === "pause" ? "Paused" : "Resumed"} ${count(r.count, "schedule")}` });
    onDone();
  };
  const failed = (e: unknown) => toast.add({ title: "Could not change them", description: errorText(e), type: "error" });
  const can = (state: ScheduleState) => picked.some((w) => scheduleState(w) === state);
  return (
    <>
      {can("active") && (
        <Button variant="quiet" onClick={() => void run("pause").catch(failed)}>
          <Pause size={16} strokeWidth={1.75} aria-hidden /> Pause
        </Button>
      )}
      {(can("paused") || can("suggested")) && (
        <Button variant="quiet" onClick={() => void run("resume").catch(failed)}>
          <Play size={16} strokeWidth={1.75} aria-hidden /> Resume
        </Button>
      )}
      <Button variant="danger" disabled={!picked.length} onClick={() => setConfirm(true)}>
        <Trash2 size={16} strokeWidth={1.75} aria-hidden /> Delete
      </Button>
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete ${count(picked.length, "schedule")}`}
        path={picked.map((w) => w.title).join(", ")}
        detail="Stops them for good. Their tasks stay."
        action="Delete"
        onConfirm={() => run("delete")}
      />
    </>
  );
}

export function ScheduleList({ onEdit, selecting, onSelectingDone }: { onEdit: (w: ScheduleSummary) => void; selecting: boolean; onSelectingDone: () => void }) {
  const schedules = useQuery({ queryKey: ["schedules"], queryFn: api.schedules });
  const list = schedules.data ?? [];
  const ids = list.map((w) => w.id);
  const selection = useSelection(ids);
  const of = (state: ScheduleState) => list.filter((w) => scheduleState(w) === state);
  return (
    <>
      <FormError error={schedules.error} />
      {schedules.isPending && <Loading />}
      {schedules.data && !list.length && <Empty title="Nothing scheduled" detail="Add one here, or ask for one in any task." />}
      {selecting && !!list.length && (
        <SelectionBar
          all={ids}
          selection={selection}
          noun="schedule"
          picks={[
            { label: "Suggested", ids: of("suggested").map((w) => w.id) },
            { label: "Done", ids: of("done").map((w) => w.id) },
            { label: "Paused", ids: of("paused").map((w) => w.id) },
            { label: "Set by the agent", ids: list.filter((w) => w.createdBy === "agent").map((w) => w.id) },
          ]}
        >
          <BulkActions picked={list.filter((w) => selection.has(w.id))} onDone={() => (selection.clear(), onSelectingDone())} />
        </SelectionBar>
      )}
      {SECTIONS.map(({ state, title }) => {
        const rows = of(state);
        if (!rows.length) return null;
        return (
          <section key={state}>
            <SectionTitle aside={state === "active" && !selecting && rows.length > 1 ? <PauseAll active={rows} /> : undefined}>{title}</SectionTitle>
            {state === "suggested" && <p className="mb-2 text-2 text-ink-3">A schedule a task suggests runs once you start it.</p>}
            <ul aria-label={title}>
              {rows.map((w) => (
                <ScheduleRow key={w.id} w={w} onEdit={() => onEdit(w)} selection={selecting ? selection : null} />
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}
