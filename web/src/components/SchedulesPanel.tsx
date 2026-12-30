// The side panel's list of a task's schedules: to start, change or delete them, and to set another.
import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { useTasks } from "../lib/ownership.ts";
import { useSchedules, useTaskSchedules } from "../lib/schedules.ts";
import { Button } from "./Form.tsx";
import { Empty, LoadState } from "./Page.tsx";
import { ScheduleDialog, type ScheduleEdit } from "./ScheduleDialog.tsx";
import { ScheduleRow } from "./ScheduleRow.tsx";

export function SchedulesPanel({ taskId }: { taskId: string }) {
  const all = useSchedules();
  const schedules = useTaskSchedules(taskId);
  // A child's runs report to its parent, so later work is set there.
  const child = !!useTasks().data?.find((t) => t.id === taskId)?.parentId;
  const [edit, setEdit] = useState<ScheduleEdit | null>(null);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-[var(--gutter)] py-4">
      {!child && (
        <Button size="sm" onClick={() => setEdit({ taskId })}>
          <CalendarClock size={14} strokeWidth={1.75} aria-hidden /> Add schedule
        </Button>
      )}
      <LoadState of={all} className="mt-3" />
      {all.data && !schedules.length && <Empty title="Nothing scheduled" detail={child ? undefined : "Add one here, or ask for one in this task."} />}
      <ul aria-label="Schedules" className="mt-2">
        {schedules.map((w) => (
          <ScheduleRow key={w.id} w={w} onEdit={() => setEdit({ schedule: w })} within={taskId} />
        ))}
      </ul>
      <ScheduleDialog edit={edit} onClose={() => setEdit(null)} />
    </div>
  );
}
