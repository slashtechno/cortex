// Delete a project or task: the confirmation names its path and counts what goes with it.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Impact } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { bytes } from "../lib/format.ts";
import { Confirm } from "./Confirm.tsx";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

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
        ? `Deletes the task, ${plural(i.tasks - 1, "child task")} and their logs.`
        : "Deletes the task and its log.",
  ];
  if (i.runningJobs) parts.push(`Stops ${plural(i.runningJobs, "running job")}.`);
  parts.push(i.files ? `Moves ${plural(i.files, "file")} (${bytes(i.bytes)}) to Trash.` : "No files to move to Trash.");
  return parts.join(" ");
}

/** `impact` given up front skips the lookup (the gallery). A task whose calls saved notes offers to delete them too. */
export function DeleteConfirm(o: {
  kind: "project" | "task";
  id: string;
  path: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (opts: { deleteNotes: boolean }) => Promise<void>;
  impact?: Impact;
}) {
  const [withNotes, setWithNotes] = useState(false);
  const impact = useQuery({
    queryKey: ["impact", o.kind, o.id],
    queryFn: () => (o.kind === "project" ? api.projectImpact(o.id) : api.taskImpact(o.id)),
    enabled: o.open && !o.impact,
    staleTime: 0,
  });
  const detail = impact.error ? `Deletes the ${o.kind} and everything in it. ${impact.error.message}` : impactText(o.kind, o.impact ?? impact.data);
  const notes = (o.impact ?? impact.data)?.notes ?? 0;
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
        <label className="mt-3 flex items-start gap-2 text-3 text-ink">
          <input type="checkbox" checked={withNotes} onChange={(e) => setWithNotes(e.target.checked)} className="mt-1 size-4 accent-[var(--ink)]" />
          <span>
            Also delete the {plural(notes, "note")} it saved<span className="block text-2 text-ink-3">Otherwise later tasks keep loading {notes === 1 ? "it" : "them"}.</span>
          </span>
        </label>
      )}
    </Confirm>
  );
}
