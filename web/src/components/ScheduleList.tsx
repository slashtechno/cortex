// Scheduled runs as rows by state (suggested, active, done, paused): each one's timing, instruction, source and last result, with Start on a suggestion and the rest in its menu, one at a time or selected together.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pause, Pencil, Play, RotateCw, Trash2 } from "lucide-react";
import { scheduleState, type ScheduleBulkAction, type ScheduleState, type ScheduleSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { ago } from "../lib/format.ts";
import type { Selection } from "../lib/selection.ts";
import { clock, useZone } from "../lib/time.ts";
import { Button, errorText, FormError } from "./Form.tsx";
import { SelectBox, selectedRow, SelectionBar } from "./SelectionBar.tsx";
import { BulkAction, BulkDelete, useBulk } from "./BulkActions.tsx";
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
const REFRESH = ["schedules", "needs"];
function useRefresh() {
  const qc = useQueryClient();
  return () => Promise.all(REFRESH.map((key) => qc.invalidateQueries({ queryKey: [key] })));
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

function ScheduleRow({ w, onEdit, selection }: { w: ScheduleSummary; onEdit: () => void; selection: Selection }) {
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
    <li ref={row} id={w.id} className={cn("flex items-start gap-2 border-b border-rule py-3", (linked || selection.has(w.id)) && selectedRow)}>
      <SelectBox selection={selection} id={w.id} name={w.title} />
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
      {!selection.on && (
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

const isActive = (w: ScheduleSummary) => scheduleState(w) === "active";
const idsOf = (list: ScheduleSummary[]) => list.map((w) => w.id);
const bulkRun = (action: ScheduleBulkAction) => (ids: string[]) => api.bulkSchedules(action, ids);

export function ScheduleList({ onEdit, selection }: { onEdit: (w: ScheduleSummary) => void; selection: Selection }) {
  const schedules = useQuery({ queryKey: ["schedules"], queryFn: api.schedules });
  const bulk = useBulk({ noun: "schedule", keys: REFRESH, selection });
  const list = schedules.data ?? [];
  const picked = list.filter((w) => selection.has(w.id));
  // Pause acts on active rows and Resume on paused or suggested ones, so a finished one-off is never started again.
  const waiting = picked.filter((w) => ["paused", "suggested"].includes(scheduleState(w)));
  const fresh = waiting.every((w) => scheduleState(w) === "suggested");
  const of = (state: ScheduleState) => list.filter((w) => scheduleState(w) === state);
  return (
    <>
      <FormError error={schedules.error} />
      {schedules.isPending && <Loading />}
      {schedules.data && !list.length && <Empty title="Nothing scheduled" detail="Add one here, or ask for one in any task." />}
      <SelectionBar
        all={idsOf(list)}
        selection={selection}
        noun="schedule"
        picks={[
          { label: "Suggested", ids: idsOf(of("suggested")) },
          { label: "Done", ids: idsOf(of("done")) },
          { label: "Paused", ids: idsOf(of("paused")) },
          { label: "Set by the agent", ids: idsOf(list.filter((w) => w.createdBy === "agent")) },
        ]}
      >
        <BulkAction bulk={bulk} icon={Pause} label="Pause" done="Paused" ids={idsOf(picked.filter(isActive))} run={bulkRun("pause")} />
        <BulkAction bulk={bulk} icon={Play} label={fresh ? "Start" : "Resume"} done={fresh ? "Started" : "Resumed"} ids={idsOf(waiting)} run={bulkRun("resume")} />
        <BulkDelete bulk={bulk} picked={picked.map((w) => ({ id: w.id, name: w.title }))} run={bulkRun("delete")} detail="Stops them for good. Their tasks stay." />
      </SelectionBar>
      {SECTIONS.map(({ state, title }) => {
        const rows = of(state);
        if (!rows.length) return null;
        return (
          <section key={state}>
            <SectionTitle
              aside={
                state === "active" &&
                !selection.on &&
                rows.length > 1 && <BulkAction bulk={bulk} icon={Pause} label="Pause all" done="Paused" ids={idsOf(rows)} run={bulkRun("pause")} className="-mr-2.5" />
              }
            >
              {title}
            </SectionTitle>
            {state === "suggested" && <p className="mb-2 text-2 text-ink-3">A schedule a task suggests runs once you start it.</p>}
            <ul aria-label={title}>
              {rows.map((w) => (
                <ScheduleRow key={w.id} w={w} onEdit={() => onEdit(w)} selection={selection} />
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}
