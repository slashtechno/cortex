// Delete a project or task: the confirmation names its path and counts what goes with it.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Impact } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { bytes, count } from "../lib/format.ts";
import { Confirm } from "./Confirm.tsx";
import { Checkbox } from "./Form.tsx";

/** The sentence under the path, from the impact counts. */
export function impactText(kind: "project" | "task", i: Impact | undefined): string {
  if (!i) return "Counting what this removes.";
  const parts = [
    kind === "project"
      ? i.tasks === 0
        ? "Deletes the project, which has no tasks."
        : i.tasks === 1
          ? "Deletes its task and the task's log."
          : `Deletes its ${i.tasks} tasks and their logs.`
      : i.tasks > 1
        ? `Deletes the task, ${count(i.tasks - 1, "child task")} and their logs.`
        : "Deletes the task and its log.",
  ];
  if (i.runningJobs) parts.push(`Stops ${count(i.runningJobs, "running job")}.`);
  parts.push(i.files ? `Moves ${count(i.files, "file")} (${bytes(i.bytes)}) to Trash.` : "No files to move to Trash.");
  return parts.join(" ");
}

/** A task whose calls saved notes offers to delete them too. */
export function DeleteConfirm(o: {
  kind: "project" | "task";
  id: string;
  path: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (opts: { deleteNotes: boolean }) => Promise<void>;
}) {
  const [withNotes, setWithNotes] = useState(false);
  const impact = useQuery({
    queryKey: ["impact", o.kind, o.id],
    queryFn: () => (o.kind === "project" ? api.projectImpact(o.id) : api.taskImpact(o.id)),
    enabled: o.open,
    staleTime: 0,
  });
  const detail = impact.error ? `Deletes the ${o.kind} and everything in it. ${impact.error.message}` : impactText(o.kind, impact.data);
  const notes = impact.data?.notes ?? 0;
  return (
    <Confirm
      open={o.open}
      onOpenChange={o.onOpenChange}
      title={`Delete ${o.kind}`}
      path={o.path}
      detail={detail}
      action="Delete"
      onConfirm={() => o.onConfirm({ deleteNotes: o.kind === "task" && notes > 0 && withNotes })}
    >
      {o.kind === "task" && notes > 0 && (
        // biome-ignore lint/a11y/noLabelWithoutControl: Checkbox renders its control inside the label
        <label className="mt-3 flex items-start gap-2 text-3 text-ink">
          <Checkbox checked={withNotes} onChange={setWithNotes} label={`Also delete the ${count(notes, "note")} it saved`} />
          <span>
            Also delete the {count(notes, "note")} it saved<span className="block text-2 text-ink-3">Otherwise {notes === 1 ? "it stays" : "they stay"} in Memory.</span>
          </span>
        </label>
      )}
    </Confirm>
  );
}
