// The ownership path, cortex / project / task / job, shown in mono wherever something owned is named or deleted.
import { useQuery } from "@tanstack/react-query";
import type { ProjectSummary, TaskSummary } from "@cortex/shared";
import { api } from "./api.ts";
import { settingsQuery } from "./queries.ts";

/** A project's shown name; the default project is General whatever its row says. */
export const projectLabel = (p: Pick<ProjectSummary, "isHome" | "name">) => (p.isHome ? "General" : p.name);

/** Where every ownership path starts. */
/** A project's name for a list row; Home goes unnamed there. */
export const projectNameOf = (projects: ProjectSummary[] | undefined, id: string) => {
  const p = projects?.find((x) => x.id === id);
  return p && !p.isHome ? projectLabel(p) : null;
};

export const ROOT = "cortex";

export type Owner = { projectId?: string | null; taskId?: string | null; jobId?: string | null; file?: string };

export function ownershipPath(projects: ProjectSummary[], tasks: TaskSummary[], o: Owner): string {
  const task = o.taskId ? tasks.find((t) => t.id === o.taskId) : undefined;
  const project = projects.find((p) => p.id === (o.projectId ?? task?.projectId));
  const parent = task?.parentId ? tasks.find((t) => t.id === task.parentId) : undefined;
  const parts = [ROOT];
  if (project) parts.push(projectLabel(project));
  if (parent) parts.push(parent.title || "Untitled");
  if (o.taskId) parts.push(task ? task.title || "Untitled" : o.taskId);
  if (o.jobId) parts.push(o.jobId);
  if (o.file) parts.push(o.file);
  return parts.join(" / ");
}

export function useProjects() {
  return useQuery({ queryKey: ["projects"], queryFn: api.projects });
}

/** Whether a task shows in the task lists: a scheduled run shows on Home until the user writes in it. */
export const listed = (t: TaskSummary) => t.kind !== "scheduled" || t.userWrote;

export function useTasks() {
  return useQuery({ queryKey: ["tasks"], queryFn: api.tasks });
}

/** Settings, Limits, shared by every screen that reads one. */
export function useSettings() {
  return useQuery(settingsQuery);
}

/** Paths from the cached project and task lists. */
export function useOwnership() {
  const projects = useProjects();
  const tasks = useTasks();
  return (o: Owner) => ownershipPath(projects.data ?? [], tasks.data ?? [], o);
}
