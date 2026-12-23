// Scheduled runs as rows by state (suggested, active, done, paused): each one's timing, instruction, source and last result, with Start on a suggestion and the rest in its menu, one at a time or selected together.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pause, Pencil, Play, RotateCw, Trash2 } from "lucide-react";
import { scheduleState, type ScheduleBulkAction, type ScheduleState, type ScheduleSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { ago, count } from "../lib/format.ts";
import { useSelection, type Selection } from "../lib/selection.ts";
import { clock, useZone } from "../lib/time.ts";
import { Button, Checkbox, errorText, FormError } from "./Form.tsx";
import { selectedRow, SelectionBar } from "./SelectionBar.tsx";
import { Confirm } from "./Confirm.tsx";
import { Empty, Loading, SectionTitle } from "./Page.tsx";
import { MenuButton, MenuItem, MenuSeparator, menuDanger, menuItem } from "./Menu.tsx";
import { useBrowsers } from "./BrowserPicker.tsx";
import { MODE_WORD } from "./ModeSwitch.tsx";
import { useToast } from "./Toaster.tsx";
import { Clamp } from "./Clamp.tsx";

const LAST: Record<NonNullable<ScheduleSummary["lastStatus"]>, string> = { surfaced: "Matched", quiet: "Nothing new", ran: "Ran", failed: "Failed" };

function source(w: ScheduleSummary): string | null {
  if (!w.source) return null;
  return w.source.tool === "web_fetch" ? String(w.source.args.url ?? "") : w.source.tool;
}

/** Needs you counts suggested and failing schedules, so it is read again with the list. */
function useRefresh() {
  const qc = useQueryClient();
  return () => Promise.all(["schedules", "needs"].map((key) => qc.invalidateQueries({ queryKey: [key] })));
}

/** The task the last run's result is in: its own, or the task a one-off continued. */
const resultLink = (w: ScheduleSummary): string | null => {
  const id = w.lastTaskId ?? (w.lastAt ? w.targetTaskId : null);
  return id ? `/t/${id}` : null;
};

const Fact = ({ label, children, className }: { label: string; children: ReactNode; className?: string }) => (
  <>
    <dt className="text-ink-3">{label}</dt>
    <dd className={cn("min-w-0 wrap-anywhere text-ink-2", className)}>{children}</dd>
  </>
);

function ScheduleRow({ w, onEdit, selection }: { w: ScheduleSummary; onEdit: () => void; selection: Selection | null }) {
  const toast = useToast();
  const refresh = useRefresh();
  const [confirm, setConfirm] = useState(false);
  const act = useMutation({
    mutationFn: async ({ run }: { run: () => Promise<unknown>; failed: string; done?: string }) => {
      await run();
      await refresh();
    },
    onSuccess: (_, { done }) => void (done && toast.add({ title: done })),
    onError: (e, { failed }) => toast.add({ title: failed, description: errorText(e), type: "error" }),
  });
  const enable = (enabled: boolean) => act.mutate({ run: () => api.updateSchedule(w.id, { enabled }), failed: enabled ? "Could not start it" : "Could not pause it" });
  const src = source(w);
  const result = resultLink(w);
  const zone = useZone();
  // Needs you links a failing schedule here by id.
  const linked = useLocation().hash === `#${w.id}`;
  const suggested = scheduleState(w) === "suggested";
  // A paused or finished one says so by its section, and a one-off's timing is its next run.
  const next = w.enabled && w.nextAt && w.timing.kind !== "once" ? `next ${clock(w.nextAt, zone)}` : null;
  // Isolated is what every run uses unless one of the user's is named here.
  const browser = useBrowsers(w.projectId).find((b) => b.id === w.browser)?.name;
  // A follow-up runs in its task, in that task's mode.
  const meta = [w.timingText, next, ...(w.targetTaskId ? [] : [MODE_WORD[w.mode], browser, !w.notify && "no notifications"])].filter(Boolean).join(" · ");
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (linked) row.current?.scrollIntoView({ block: "center" });
  }, [linked]);
  return (
    <li ref={row} id={w.id} className={cn("flex items-start gap-2 border-b border-rule py-3", (linked || selection?.has(w.id)) && selectedRow)}>
      {selection && <Checkbox label={`Select ${w.title}`} checked={selection.has(w.id)} onChange={() => selection.toggle(w.id)} />}
      <div className="min-w-0 flex-1">
        <p className="truncate text-3 font-medium text-ink">{w.title}</p>
        <p className="text-2 text-ink-2 tabular-nums">{meta}</p>
        <dl className="mt-1 grid grid-cols-[3.5rem_minmax(0,1fr)] gap-y-0.5 text-2">
          {w.instruction && <Fact label="Does">{suggested ? w.instruction : <Clamp lines={2}>{w.instruction}</Clamp>}</Fact>}
          {src && (
            <Fact label="Source" className="font-mono text-1 leading-5">
              {src}
            </Fact>
          )}
          {w.createdBy === "agent" && w.originTaskTitle && (
            <Fact label="From" className="truncate">
              {w.originTaskTitle}
            </Fact>
          )}
          {w.targetTaskId && <Fact label="In">{w.targetTaskTitle ?? "Its task"}</Fact>}
          {w.lastAt && (
            <Fact label="Last">
              <span className={w.lastStatus === "failed" ? "text-fail" : undefined}>
                {w.lastStatus ? LAST[w.lastStatus] : ""} {ago(w.lastAt)}
              </span>
              {result && (
                <Link to={result} className="ml-2 underline underline-offset-2">
                  Open
                </Link>
              )}
              {!w.targetTaskId && (
                <Link to={`/tasks?schedule=${w.id}`} className="ml-2 underline underline-offset-2">
                  All runs
                </Link>
              )}
              {w.lastResult && (
                <Clamp lines={3} className="text-ink-3">
                  {w.lastResult}
                </Clamp>
              )}
            </Fact>
          )}
        </dl>
      </div>
      {!selection && (
        // Taller than the title's line, which they sit on without pushing it down.
        <div className="-my-1.5 flex items-center gap-1">
          {suggested && (
            <Button size="sm" disabled={act.isPending} onClick={() => enable(true)}>
              <Play size={14} strokeWidth={1.75} aria-hidden /> Start
            </Button>
          )}
          <MenuButton label={`${w.title} menu`}>
            {!suggested && (
              <MenuItem className={menuItem} disabled={act.isPending} onClick={() => enable(!w.enabled)}>
                {w.enabled ? <Pause size={16} strokeWidth={1.75} aria-hidden /> : <Play size={16} strokeWidth={1.75} aria-hidden />} {w.enabled ? "Pause" : "Resume"}
              </MenuItem>
            )}
            <MenuItem className={menuItem} disabled={act.isPending} onClick={() => act.mutate({ run: () => api.runSchedule(w.id), failed: "Run failed", done: `Ran ${w.title}` })}>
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
      )}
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

/** One action on several schedules, with a toast of how many it changed. */
function useBulk() {
  const refresh = useRefresh();
  const toast = useToast();
  return useMutation({
    mutationFn: async ({ action, rows }: { action: ScheduleBulkAction; rows: ScheduleSummary[]; done: string }) => {
      const r = await api.bulkSchedules(
        action,
        rows.map((w) => w.id),
      );
      await refresh();
      return r;
    },
    onSuccess: (r, { done }) => void toast.add({ title: `${done} ${count(r.count, "schedule")}` }),
    // Confirm shows a failed delete itself.
    onError: (e, { action }) => action !== "delete" && toast.add({ title: "Could not change them", description: errorText(e), type: "error" }),
  });
}

/** Pauses every active schedule at once; each resumes on its own. */
function PauseAll({ active }: { active: ScheduleSummary[] }) {
  const bulk = useBulk();
  return (
    <Button variant="quiet" size="sm" className="-mr-2.5" disabled={bulk.isPending} onClick={() => bulk.mutate({ action: "pause", rows: active, done: "Paused" })}>
      <Pause size={14} strokeWidth={1.75} aria-hidden /> Pause all
    </Button>
  );
}

/** Pause, Resume and Delete for the selected rows; Delete confirms with the count. */
function BulkActions({ picked, onDone }: { picked: ScheduleSummary[]; onDone: () => void }) {
  const bulk = useBulk();
  const [confirm, setConfirm] = useState(false);
  // Pause acts on active rows and Resume on paused or suggested ones, so a finished one-off is never started again.
  const active = picked.filter((w) => scheduleState(w) === "active");
  const waiting = picked.filter((w) => ["paused", "suggested"].includes(scheduleState(w)));
  const fresh = waiting.every((w) => scheduleState(w) === "suggested");
  return (
    <>
      {active.length > 0 && (
        <Button variant="quiet" size="sm" disabled={bulk.isPending} onClick={() => bulk.mutate({ action: "pause", rows: active, done: "Paused" }, { onSuccess: onDone })}>
          <Pause size={14} strokeWidth={1.75} aria-hidden /> Pause
        </Button>
      )}
      {waiting.length > 0 && (
        <Button variant="quiet" size="sm" disabled={bulk.isPending} onClick={() => bulk.mutate({ action: "resume", rows: waiting, done: fresh ? "Started" : "Resumed" }, { onSuccess: onDone })}>
          <Play size={14} strokeWidth={1.75} aria-hidden /> {fresh ? "Start" : "Resume"}
        </Button>
      )}
      <Button variant="danger" size="sm" disabled={!picked.length || bulk.isPending} onClick={() => setConfirm(true)}>
        <Trash2 size={14} strokeWidth={1.75} aria-hidden /> Delete
      </Button>
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete ${count(picked.length, "schedule")}`}
        path={picked.map((w) => w.title).join(", ")}
        detail="Stops them for good. Their tasks stay."
        action="Delete"
        onConfirm={async () => {
          await bulk.mutateAsync({ action: "delete", rows: picked, done: "Deleted" });
          onDone();
        }}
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
