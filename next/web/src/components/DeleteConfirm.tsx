// Delete a project or task: the confirmation names its path and counts what goes with it.
import { useQuery } from "@tanstack/react-query";
import type { Impact } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { bytes } from "../lib/format.ts";
import { Confirm } from "./Confirm.tsx";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The sentence under the path, from the impact counts. */
export function impactText(kind: "project" | "task", i: Impact | undefined): string {
  if (!i) return "Counting what this removes.";
  const parts = [kind === "project" ? (i.tasks === 0 ? "Deletes the project, which has no tasks." : i.tasks === 1 ? "Deletes its task and the task's log." : `Deletes its ${i.tasks} tasks and their logs.`) : i.tasks > 1 ? `Deletes the task, ${plural(i.tasks - 1, "child task")} and their logs.` : "Deletes the task and its log."];
  if (i.runningJobs) parts.push(`Stops ${plural(i.runningJobs, "running job")}.`);
  parts.push(i.files ? `Moves ${plural(i.files, "file")} (${bytes(i.bytes)}) to Trash.` : "No files to move to Trash.");
  return parts.join(" ");
}

/** `impact` given up front skips the lookup (the gallery). */
export function DeleteConfirm(o: { kind: "project" | "task"; id: string; path: string; open: boolean; onOpenChange: (open: boolean) => void; onConfirm: () => Promise<void>; impact?: Impact }) {
  const impact = useQuery({
    queryKey: ["impact", o.kind, o.id],
    queryFn: () => (o.kind === "project" ? api.projectImpact(o.id) : api.taskImpact(o.id)),
    enabled: o.open && !o.impact,
    staleTime: 0,
  });
  const detail = impact.error ? `Deletes the ${o.kind} and everything in it. ${impact.error.message}` : impactText(o.kind, o.impact ?? impact.data);
  return <Confirm open={o.open} onOpenChange={o.onOpenChange} title={`Delete ${o.kind}`} path={o.path} detail={detail} action="Delete" onConfirm={o.onConfirm} />;
}
