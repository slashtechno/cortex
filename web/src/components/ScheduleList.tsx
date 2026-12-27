// The Scheduled page's rows by state (suggested, active, done, paused), acted on one at a time or selected together.
import { Pause, Play } from "lucide-react";
import { scheduleState, type ScheduleBulkAction, type ScheduleState, type ScheduleSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { useSchedules } from "../lib/schedules.ts";
import type { Selection } from "../lib/selection.ts";
import { SelectionBar } from "./SelectionBar.tsx";
import { BulkAction, BulkDelete, useBulk } from "./BulkActions.tsx";
import { Empty, LoadState, SectionTitle } from "./Page.tsx";
import { ScheduleRow } from "./ScheduleRow.tsx";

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
  const schedules = useSchedules();
  const bulk = useBulk({ noun: "schedule", changes: "schedule", selection });
  const list = schedules.data ?? [];
  const picked = list.filter((w) => selection.has(w.id));
  // Pause acts on active rows and Resume on paused or suggested ones, so a finished one-off is never started again.
  const waiting = picked.filter((w) => ["paused", "suggested"].includes(scheduleState(w)));
  const fresh = waiting.every((w) => scheduleState(w) === "suggested");
  const of = (state: ScheduleState) => list.filter((w) => scheduleState(w) === state);
  return (
    <>
      <LoadState of={schedules} />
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
