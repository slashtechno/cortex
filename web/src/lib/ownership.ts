// The ownership path, cortex / project / task, shown in mono wherever something owned is named or deleted.
import { useQuery } from "@tanstack/react-query";
import { UNCATEGORIZED, RECOMMENDED_LIMITS, runState, type NeedsYou, type ProjectSummary, type TaskSummary } from "@cortex/shared";
import { api } from "./api.ts";

/** The projects as places for memories: every task loads those of Uncategorized. */
export const memoryPlaces = (projects: ProjectSummary[]) => projects.map((p) => (p.id === UNCATEGORIZED ? { ...p, name: "Every task" } : p));

/** A project's name for a list row; Uncategorized goes unnamed there. */
export const projectNameOf = (projects: ProjectSummary[] | undefined, id: string | undefined) => {
  const p = projects?.find((x) => x.id === id);
  return p && p.id !== UNCATEGORIZED ? p.name : null;
};

export const taskTitle = (t: { title: string } | undefined) => t?.title || "Untitled";

export const ROOT = "cortex";

export type Owner = { projectId?: string | null; taskId?: string | null; file?: string };

export function ownershipPath(projects: ProjectSummary[], tasks: TaskSummary[], o: Owner): string {
  const task = o.taskId ? tasks.find((t) => t.id === o.taskId) : undefined;
  const project = projects.find((p) => p.id === (o.projectId ?? task?.projectId));
  const parent = task?.parentId ? tasks.find((t) => t.id === task.parentId) : undefined;
  const parts = [ROOT];
  if (project && !(project.id === UNCATEGORIZED && o.taskId)) parts.push(project.name);
  if (parent) parts.push(taskTitle(parent));
  if (o.taskId) parts.push(task ? taskTitle(task) : o.taskId);
  // The file's own folders read like the owners before them.
  if (o.file) parts.push(...o.file.split("/").filter(Boolean));
  return parts.join(" / ");
}

export function useProjects() {
  return useQuery({ queryKey: ["projects"], queryFn: api.projects });
}

/** Whether a task shows in the task lists: a scheduled run shows on Home until the user writes in it. */
export const listed = (t: TaskSummary) => t.kind !== "scheduled" || t.userWrote;

/** Projects by their latest task a list shows, Uncategorized among them; one without tasks counts from when it was made. */
export function byActivity(projects: readonly ProjectSummary[], tasks: readonly TaskSummary[]): ProjectSummary[] {
  const at = (p: ProjectSummary) => Math.max(p.createdAt, ...tasks.filter((t) => t.projectId === p.id && !t.parentId && listed(t)).map((t) => t.updatedAt));
  return [...projects].sort((a, b) => at(b) - at(a));
}

/** The tasks with a call waiting for the user. */
export function useWaiting(): ReadonlySet<string> {
  const needs = useNeeds();
  return new Set((needs.data?.tasks ?? []).map((w) => w.taskId));
}

/** Whether a child task shows in the lists without unfolding: while it runs or waits for the user. */
export const childActive = (t: TaskSummary, waiting: ReadonlySet<string>) => ["running", "waiting"].includes(runState(t.status)) || waiting.has(t.id);

/** The top task above a task, so a child's commands, waiting calls and runs count on its parent. */
export function rootOf(tasks: readonly TaskSummary[]): (id: string | null) => string | null {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return (id) => {
    let t = id ? byId.get(id) : undefined;
    while (t?.parentId && byId.has(t.parentId)) t = byId.get(t.parentId);
    return t?.id ?? null;
  };
}

/** Tasks whose calls wait for the user, which a list keeps in view whatever their run did. */
export function useNeeds(enabled = true) {
  return useQuery({ queryKey: ["needs"], queryFn: api.needs, enabled });
}

/** The rows in Needs you, for its heading and the nav's badge; `unreachable`: the providers that cannot be reached. */
export function needsCount({ tasks, failed, schedules, suggested }: NeedsYou, unreachable: number): number {
  // Suggested memories and skills share one row.
  return tasks.length + failed.length + schedules.length + unreachable + (suggested.memories || suggested.skills ? 1 : 0) + (suggested.schedules ? 1 : 0);
}

export function useTasks() {
  return useQuery({ queryKey: ["tasks"], queryFn: api.tasks });
}

/** Every connection; the live stream says when one changes. */
export function useConnections() {
  return useQuery({ queryKey: ["connections"], queryFn: api.connections, staleTime: Number.POSITIVE_INFINITY });
}

/** Settings, Limits, shared by every screen that reads one. */
export function useSettings() {
  return useQuery({ queryKey: ["settings"], queryFn: api.settings });
}

/** One limit as set, or its recommended value until the settings load. */
export const useLimit = (key: keyof typeof RECOMMENDED_LIMITS) => useSettings().data?.values[key] ?? RECOMMENDED_LIMITS[key];

/** Paths from the cached project and task lists. */
export function useOwnership() {
  const projects = useProjects();
  const tasks = useTasks();
  return (o: Owner) => ownershipPath(projects.data ?? [], tasks.data ?? [], o);
}
