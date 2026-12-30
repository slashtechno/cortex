// One schedule: its timing, instruction, source and last result, with Start on a suggestion and the rest in its menu.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { useMutation } from "@tanstack/react-query";
import { Pause, Pencil, Play, RotateCw, Trash2 } from "lucide-react";
import { connectionTool, scheduleState, type ConnectionSummary, type ScheduleSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { ago } from "../lib/format.ts";
import { projectNameOf, useConnections, useProjects } from "../lib/ownership.ts";
import { refresh } from "../lib/queries.ts";
import type { Selection } from "../lib/selection.ts";
import { clock, useZone } from "../lib/time.ts";
import { Button } from "./Form.tsx";
import { SelectBox, selectedRow } from "./SelectionBar.tsx";
import { Confirm } from "./Confirm.tsx";
import { MenuButton, MenuItem, MenuSeparator, menuDanger, menuItem } from "./Menu.tsx";
import { useBrowsers } from "./BrowserPicker.tsx";
import { MODE_WORD } from "./ModeSwitch.tsx";
import { useToast } from "./Toaster.tsx";
import { Clamp } from "./Clamp.tsx";

const LAST: Record<NonNullable<ScheduleSummary["lastStatus"]>, string> = { surfaced: "Matched", quiet: "Nothing new", ran: "Ran", failed: "Failed" };

function source(w: ScheduleSummary, connections?: ConnectionSummary[]): string | null {
  if (!w.source) return null;
  if (w.source.tool === "web_fetch") return String(w.source.args.url ?? "");
  const c = connectionTool(w.source.tool, connections);
  return c ? `${c.name}: ${c.tool}` : w.source.tool;
}

/** The task the last run's result is in: its own, or the task it continues. */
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

/** `selection`: on the Scheduled page, where rows are picked together. `within`: the task whose page shows it, which then goes unnamed. */
export function ScheduleRow({ w, onEdit, selection, within }: { w: ScheduleSummary; onEdit: () => void; selection?: Selection; within?: string }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const act = useMutation({
    mutationFn: async ({ run }: { run: () => Promise<unknown>; failed: string; done?: string }) => {
      await run();
      await refresh("schedule");
    },
    onSuccess: (_, { done }) => void (done && toast.add({ title: done })),
    onError: (e, { failed }) => toast.failed(failed)(e),
  });
  const enable = (enabled: boolean) => act.mutate({ run: () => api.updateSchedule(w.id, { enabled }), failed: enabled ? "Could not start it" : "Could not pause it" });
  const projects = useProjects().data;
  const src = source(w, useConnections().data);
  const result = resultLink(w);
  const zone = useZone();
  // Needs you links a failing schedule here by id.
  const linked = useLocation().hash === `#${w.id}`;
  const suggested = scheduleState(w) === "suggested";
  // On the Scheduled page its section says a row is paused or done.
  const state = within ? { paused: "Paused", done: "Done", active: null, suggested: null }[scheduleState(w)] : null;
  // A one-off's timing is its next run.
  const next = w.enabled && w.nextAt && w.timing.kind !== "once" ? `next ${clock(w.nextAt, zone)}` : null;
  // Isolated is what every run uses unless one of the user's is named here.
  const browser = useBrowsers(w.projectId).find((b) => b.id === w.browser)?.name;
  const meta = [state, w.timingText, next, !w.notify && "no notifications"].filter(Boolean).join(" · ");
  // A run that continues a task has that task's project, mode and browser.
  const fresh = ["A new task each time", projectNameOf(projects, w.projectId), MODE_WORD[w.mode], browser].filter(Boolean).join(" · ");
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (linked) row.current?.scrollIntoView({ block: "center" });
  }, [linked]);
  return (
    <li ref={row} id={selection && w.id} className={cn("flex items-start gap-2 border-b border-rule py-3", (linked || selection?.has(w.id)) && selectedRow)}>
      {selection && <SelectBox selection={selection} id={w.id} name={w.title} />}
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
          {w.createdBy === "agent" && w.originTaskTitle && w.originTaskId !== within && w.originTaskId !== w.targetTaskId && (
            <Fact label="From" className="truncate">
              <Link to={`/t/${w.originTaskId}`} className="underline underline-offset-2">
                {w.originTaskTitle}
              </Link>
            </Fact>
          )}
          <Fact label="Runs in" className={w.targetTaskId ? "truncate" : undefined}>
            {!w.targetTaskId ? (
              fresh
            ) : w.targetTaskId === within ? (
              "This task"
            ) : (
              <Link to={`/t/${w.targetTaskId}`} className="underline underline-offset-2">
                {w.targetTaskTitle || "Untitled"}
              </Link>
            )}
          </Fact>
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
      {!selection?.on && (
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
          await refresh("schedule");
        }}
      />
    </li>
  );
}
