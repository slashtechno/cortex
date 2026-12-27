// The form to set or edit a schedule: the short one for a follow-up, which continues its task, else the full one.
import type { ScheduleSummary } from "@cortex/shared";
import { refresh } from "../lib/queries.ts";
import { FollowUpForm } from "./FollowUpForm.tsx";
import { Dialog } from "./Form.tsx";
import { ScheduleForm } from "./ScheduleForm.tsx";

/** `schedule`: the one to edit. `taskId`: the task a new follow-up continues. */
export type ScheduleEdit = { schedule?: ScheduleSummary; taskId?: string };

export function ScheduleDialog({ edit, onClose }: { edit: ScheduleEdit | null; onClose: () => void }) {
  const taskId = edit?.taskId ?? edit?.schedule?.targetTaskId;
  const done = () => {
    onClose();
    void refresh("schedule");
  };
  return (
    <Dialog open={!!edit} onOpenChange={(o) => !o && onClose()} title={edit?.schedule ? "Edit schedule" : taskId ? "Follow up later" : "New schedule"}>
      {edit &&
        (taskId ? (
          <FollowUpForm key={edit.schedule?.id ?? "new"} taskId={taskId} schedule={edit.schedule} onDone={done} />
        ) : (
          <ScheduleForm key={edit.schedule?.id ?? "new"} schedule={edit.schedule} onDone={done} />
        ))}
    </Dialog>
  );
}
