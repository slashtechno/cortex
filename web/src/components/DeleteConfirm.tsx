// Delete projects and tasks, one or many: the confirmation names them and counts what goes with them.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Impact, Owned } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { bytes, count, plural } from "../lib/format.ts";
import { refresh } from "../lib/queries.ts";
import { Confirm } from "./Confirm.tsx";
import { Checkbox } from "./Form.tsx";

/** "2 projects and 3 tasks". */
export const ownedText = ({ projects = [], tasks = [] }: Owned) => [projects.length && count(projects.length, "project"), tasks.length && count(tasks.length, "task")].filter(Boolean).join(" and ");

function removed({ projects = [], tasks = [] }: Owned, all: number): string {
  if (projects.length + tasks.length > 1) return all ? `Deletes ${count(all, "task")} in all, with their logs.` : "Deletes the projects, which have no tasks.";
  if (projects.length) return all === 0 ? "Deletes the project, which has no tasks." : all === 1 ? "Deletes its task and the task's log." : `Deletes its ${all} tasks and their logs.`;
  return all > 1 ? `Deletes the task, ${count(all - 1, "child task")} and their logs.` : "Deletes the task and its log.";
}

/** The sentence under the path, from the impact counts. */
export function impactText(what: Owned, i: Impact | undefined): string {
  if (!i) return "Counting what this removes.";
  const parts = [removed(what, i.tasks)];
  if (i.apps.length) parts.push(`Keeps the ${plural("app", i.apps.length)} ${new Intl.ListFormat("en").format(i.apps)}.`);
  if (i.runningJobs) parts.push(`Stops ${count(i.runningJobs, "running job")}.`);
  if (i.schedules) parts.push(`Deletes ${count(i.schedules, "schedule")}.`);
  parts.push(i.files ? `Moves ${count(i.files, "file")} (${bytes(i.bytes)}) to Trash.` : "No files to move to Trash.");
  return parts.join(" ");
}

/** Tasks whose calls saved memories offer to delete them too. */
export function DeleteConfirm({
  what,
  path,
  open,
  onOpenChange,
  onDeleted,
}: {
  what: Owned;
  path: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void | Promise<void>;
}) {
  const [withMemories, setWithMemories] = useState(false);
  const impact = useQuery({ queryKey: ["impact", what], queryFn: () => api.impact(what), enabled: open, staleTime: 0 });
  const many = (what.projects?.length ?? 0) + (what.tasks?.length ?? 0) > 1;
  const memories = impact.data?.memories ?? 0;
  return (
    <Confirm
      open={open}
      onOpenChange={(o) => {
        // A tick is for one delete, never carried to the next.
        setWithMemories(false);
        onOpenChange(o);
      }}
      title={many ? `Delete ${ownedText(what)}` : `Delete ${what.projects?.length ? "project" : "task"}`}
      path={path}
      detail={impact.error ? `Deletes everything in ${many ? "them" : "it"}. ${impact.error.message}` : impactText(what, impact.data)}
      action="Delete"
      onConfirm={async () => {
        await api.delete(what, memories > 0 && withMemories);
        await refresh("project", "task");
        await onDeleted?.();
      }}
    >
      {memories > 0 && (
        // biome-ignore lint/a11y/noLabelWithoutControl: Checkbox renders its control inside the label
        <label className="mt-3 flex items-start gap-2 text-3 text-ink">
          <Checkbox checked={withMemories} onChange={setWithMemories} label={`Also delete the ${count(memories, "memory")} saved`} />
          <span>
            Also delete the {count(memories, "memory")} {what.tasks?.length === 1 ? "it" : "they"} saved
            <span className="block text-2 text-ink-3">Otherwise {memories === 1 ? "it stays" : "they stay"} in Memories.</span>
          </span>
        </label>
      )}
    </Confirm>
  );
}
