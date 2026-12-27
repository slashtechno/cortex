// The selection bar for tasks and projects: Stop and Move for the tasks, and one Delete for all that is picked.
import { useState } from "react";
import { CircleStop, FolderInput, Trash2 } from "lucide-react";
import { runState, type ProjectSummary, type TaskSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { projectLabel, taskTitle, useProjects, useTasks } from "../lib/ownership.ts";
import type { Selection } from "../lib/selection.ts";
import { BulkAction, BulkButton, useBulk } from "./BulkActions.tsx";
import { DeleteConfirm, ownedText } from "./DeleteConfirm.tsx";
import { MoveDialog } from "./MoveDialog.tsx";
import { SelectionBar, type QuickPick } from "./SelectionBar.tsx";
import { useToast } from "./Toaster.tsx";

/** `tasks` and `projects`: the rows that can be picked. A task's children go with it. */
export function TaskSelectionBar({ selection, tasks, projects = [], all, picks }: { selection: Selection; tasks: TaskSummary[]; projects?: ProjectSummary[]; all: string[]; picks: QuickPick[] }) {
  const toast = useToast();
  const everyTask = useTasks().data ?? [];
  const everyProject = useProjects().data ?? [];
  const bulk = useBulk({ noun: "task", changes: "task", selection });
  const [open, setOpen] = useState<"move" | "delete" | null>(null);
  const picked = tasks.filter((t) => selection.has(t.id));
  const pickedProjects = projects.filter((p) => selection.has(p.id));
  const what = { projects: pickedProjects.map((p) => p.id), tasks: picked.map((t) => t.id) };
  const running = everyTask.filter((t) => (selection.has(t.id) || (t.parentId && selection.has(t.parentId))) && runState(t.status) === "running").map((t) => t.id);
  const close = (o: boolean) => !o && setOpen(null);
  return (
    <SelectionBar all={all} selection={selection} noun={projects.length ? "item" : "task"} picks={picks}>
      <BulkAction
        bulk={bulk}
        icon={CircleStop}
        label="Stop"
        done="Stopped"
        ids={running}
        run={async (ids) => {
          await Promise.all(ids.map((id) => api.stop(id)));
          return { count: ids.length };
        }}
      />
      {picked.length > 0 && !pickedProjects.length && everyProject.length > 1 && <BulkButton icon={FolderInput} label="Move to" disabled={bulk.act.isPending} onClick={() => setOpen("move")} />}
      <BulkButton icon={Trash2} label="Delete" danger disabled={!selection.ids.size || bulk.act.isPending} onClick={() => setOpen("delete")} />
      <MoveDialog noun="task" items={picked} open={open === "move"} onOpenChange={close} onMoved={() => selection.setOn(false)} />
      <DeleteConfirm
        what={what}
        path={[...pickedProjects.map((p) => projectLabel(p)), ...picked.map(taskTitle)].join(", ")}
        open={open === "delete"}
        onOpenChange={close}
        onDeleted={() => {
          toast.add({ title: `Deleted ${ownedText(what)}` });
          selection.setOn(false);
        }}
      />
    </SelectionBar>
  );
}
