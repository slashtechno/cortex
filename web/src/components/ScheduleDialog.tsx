// The form to set or edit a schedule, in a dialog.
import type { ScheduleSummary } from "@cortex/shared";
import { refresh } from "../lib/queries.ts";
import { Dialog } from "./Form.tsx";
import { ScheduleForm } from "./ScheduleForm.tsx";

/** `schedule`: the one to edit. `taskId`: the task a new one is set in. */
export type ScheduleEdit = { schedule?: ScheduleSummary; taskId?: string };

export function ScheduleDialog({ edit, onClose }: { edit: ScheduleEdit | null; onClose: () => void }) {
  const done = () => {
    onClose();
    void refresh("schedule");
  };
  return (
    <Dialog open={!!edit} onOpenChange={(o) => !o && onClose()} title={edit?.schedule ? "Edit schedule" : "New schedule"}>
      {edit && <ScheduleForm key={edit.schedule?.id ?? "new"} schedule={edit.schedule} taskId={edit.taskId} onDone={done} />}
    </Dialog>
  );
}
