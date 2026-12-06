// Paths under /work/projects, read back into their owners, and the tree flattened into rows for a virtual list.
import type { FileEntry, ProjectSummary, TaskSummary } from "@cortex/shared";
import { ownershipPath, projectLabel, ROOT } from "./ownership.ts";

export type Row = { path: string; name: string; label: string; depth: number; type: FileEntry["type"]; size: number | null; kind: "project" | "task" | "shared" | "entry"; taskId?: string };

const TASK_DIR = /^t_[\w-]+$/;

/** `projects/<slug>/<task id or shared>/rest` read as its owner, for the ownership path. */
export function ownerOfPath(path: string, projects: ProjectSummary[]) {
  const [, slug, folder, ...rest] = path.split("/");
  const project = projects.find((p) => p.slug === slug);
  const taskId = folder && TASK_DIR.test(folder) ? folder : null;
  const file = [taskId ? null : folder, ...rest].filter(Boolean).join("/");
  return { projectId: project?.id ?? null, taskId, file };
}

export function filePath(path: string, projects: ProjectSummary[], tasks: TaskSummary[]): string {
  const o = ownerOfPath(path, projects);
  // A deleted project's items in Trash keep their folder names.
  if (!o.projectId) return [ROOT, ...path.split("/").slice(1)].join(" / ");
  return ownershipPath(projects, tasks, { ...o, file: o.file || undefined });
}

/** Folders that hold a path, so it can be revealed. */
export function ancestors(path: string): string[] {
  const parts = path.split("/");
  return parts.slice(1, -1).map((_, i) => parts.slice(0, i + 2).join("/"));
}

/** Depth-first rows of every expanded folder; listings not loaded yet show nothing below their folder. */
export function flatten(projects: ProjectSummary[], tasks: TaskSummary[], expanded: Set<string>, listing: (path: string) => FileEntry[] | undefined): Row[] {
  const rows: Row[] = [];
  const walk = (dir: string, depth: number) => {
    for (const e of listing(dir) ?? []) {
      const path = `${dir}/${e.name}`;
      const task = depth === 1 && TASK_DIR.test(e.name) ? tasks.find((t) => t.id === e.name) : undefined;
      const kind = depth === 1 && e.type === "dir" ? (e.name === "shared" ? "shared" : TASK_DIR.test(e.name) ? "task" : "entry") : "entry";
      rows.push({
        path,
        name: e.name,
        label: task ? task.title || "Untitled" : e.name,
        depth,
        type: e.type,
        size: e.type === "dir" ? null : e.size,
        kind,
        ...(kind === "task" ? { taskId: e.name } : {}),
      });
      if (e.type === "dir" && expanded.has(path)) walk(path, depth + 1);
    }
  };
  for (const p of projects) {
    const path = `projects/${p.slug}`;
    rows.push({ path, name: p.slug, label: projectLabel(p), depth: 0, type: "dir", size: null, kind: "project" });
    if (expanded.has(path)) walk(path, 1);
  }
  return rows;
}

export const isImage = (name: string) => /\.(png|jpe?g|gif|webp|avif|bmp|ico)$/i.test(name);
export const isMarkdown = (name: string) => /\.(md|markdown)$/i.test(name);
