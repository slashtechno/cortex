// What this task suggested and the user has not decided: schedules to start and notes to keep, at the end of its log.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { HOME_PROJECT, scheduleState, type NoteSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { useTaskSchedules } from "../lib/schedules.ts";
import { Entry } from "./Entry.tsx";
import { Dialog } from "./Form.tsx";
import { NoteForm, NoteRow } from "./Notes.tsx";
import { ScheduleDialog, type ScheduleEdit } from "./ScheduleDialog.tsx";
import { ScheduleRow } from "./ScheduleRow.tsx";

export function Suggested({ taskId }: { taskId: string }) {
  // Suggestions of every project come with any project's notes.
  const all = useQuery({ queryKey: ["notes", HOME_PROJECT], queryFn: () => api.notes(HOME_PROJECT) });
  const notes = (all.data?.suggested ?? []).filter((n) => n.sourceTaskId === taskId);
  const schedules = useTaskSchedules(taskId).filter((w) => w.originTaskId === taskId && scheduleState(w) === "suggested");
  const [edit, setEdit] = useState<ScheduleEdit | null>(null);
  const [note, setNote] = useState<NoteSummary | null>(null);
  if (!notes.length && !schedules.length) return null;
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
          {notes.map((n) => (
            <NoteRow key={n.id} n={n} within={taskId} onEdit={() => setNote(n)} />
          ))}
        </div>
      </section>
      <ScheduleDialog edit={edit} onClose={() => setEdit(null)} />
      <Dialog open={!!note} onOpenChange={(o) => !o && setNote(null)} title="Edit note">
        {note && <NoteForm projectId={note.projectId} note={note} onClose={() => setNote(null)} />}
      </Dialog>
    </Entry>
  );
}
