// What this task suggested and the user has not decided: schedules to start and memories to keep, at the end of its log.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { UNCATEGORIZED, scheduleState, type MemorySummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { useTaskSchedules } from "../lib/schedules.ts";
import { Entry } from "./Entry.tsx";
import { Dialog } from "./Form.tsx";
import { MemoryForm, MemoryRow } from "./Memories.tsx";
import { ScheduleDialog, type ScheduleEdit } from "./ScheduleDialog.tsx";
import { ScheduleRow } from "./ScheduleRow.tsx";

export function Suggested({ taskId }: { taskId: string }) {
  // Suggestions of every project come with any project's memories.
  const all = useQuery({ queryKey: ["memories", UNCATEGORIZED], queryFn: () => api.memories(UNCATEGORIZED) });
  const memories = (all.data?.suggested ?? []).filter((n) => n.sourceTaskId === taskId);
  const schedules = useTaskSchedules(taskId).filter((w) => w.originTaskId === taskId && scheduleState(w) === "suggested");
  const [edit, setEdit] = useState<ScheduleEdit | null>(null);
  const [memory, setMemory] = useState<MemorySummary | null>(null);
  if (!memories.length && !schedules.length) return null;
  return (
    <Entry label="suggests" state="waiting">
      <section aria-label="Suggested by this task" className="mt-0.5 rounded-2 border border-signal px-3 pt-3">
        <p className="text-3 font-medium text-ink">Suggested</p>
        <div className="[&>*:last-child]:border-b-0 [&>ul:last-child>li:last-child]:border-b-0">
          {schedules.length > 0 && (
            <ul aria-label="Schedules">
              {schedules.map((w) => (
                <ScheduleRow key={w.id} w={w} onEdit={() => setEdit({ schedule: w })} within={taskId} />
              ))}
            </ul>
          )}
          {memories.map((n) => (
            <MemoryRow key={n.id} n={n} within={taskId} onEdit={() => setMemory(n)} />
          ))}
        </div>
      </section>
      <ScheduleDialog edit={edit} onClose={() => setEdit(null)} />
      <Dialog open={!!memory} onOpenChange={(o) => !o && setMemory(null)} title="Edit memory">
        {memory && <MemoryForm projectId={memory.projectId} memory={memory} onClose={() => setMemory(null)} />}
      </Dialog>
    </Entry>
  );
}
