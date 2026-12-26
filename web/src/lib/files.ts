// Paths under /work/projects and /work/apps, read back into their owners, and the tree flattened into rows for a virtual list.
import type { FileEntry, ProjectSummary, TaskSummary } from "@cortex/shared";
import { ownershipPath, projectLabel, ROOT, taskTitle } from "./ownership.ts";

export type Row = { path: string; name: string; label: string; depth: number; type: FileEntry["type"]; size: number | null; kind: "root" | "task" | "shared" | "entry"; taskId?: string };

const APPS = "apps";
const TASK_DIR = /^t_[\w-]+$/;

/** `projects/<slug>/<task id or shared>/rest` read as its owner, for the ownership path. */
function ownerOfPath(path: string, projects: ProjectSummary[]) {
  const [, slug, folder, ...rest] = path.split("/");
  const project = projects.find((p) => p.slug === slug);
  const taskId = folder && TASK_DIR.test(folder) ? folder : null;
  const file = [taskId ? null : folder, ...rest].filter(Boolean).join("/");
  return { projectId: project?.id ?? null, taskId, file };
}

export function filePath(path: string, projects: ProjectSummary[], tasks: TaskSummary[]): string {
  if (path.startsWith(`${APPS}/`)) return [ROOT, "Apps", ...path.split("/").slice(1)].join(" / ");
  const o = ownerOfPath(path, projects);
  // A deleted task's folder has only its id to go by.
  if (o.projectId && o.taskId && !tasks.some((t) => t.id === o.taskId)) return ownershipPath(projects, tasks, { projectId: o.projectId, taskId: null, file: `Task folder/${o.file}` });
  // A deleted project's items in Trash keep their folder names.
  if (!o.projectId) return [ROOT, ...path.split("/").slice(1)].join(" / ");
  return ownershipPath(projects, tasks, { ...o, file: o.file || undefined });
}

/** Folders that hold a path, so it can be revealed. */
export function ancestors(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  // `projects` itself has no row.
  return parts.map((_, i) => parts.slice(0, i + 1).join("/")).filter((p) => p !== "projects");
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
        label: task ? taskTitle(task) : e.name,
        depth,
        type: e.type,
        size: e.type === "dir" ? null : e.size,
        kind,
        ...(kind === "task" ? { taskId: e.name } : {}),
      });
      if (e.type === "dir" && expanded.has(path)) walk(path, depth + 1);
    }
  };
  for (const { path, name, label } of [...projects.map((p) => ({ path: `projects/${p.slug}`, name: p.slug, label: projectLabel(p) })), { path: APPS, name: APPS, label: "Apps" }]) {
    rows.push({ path, name, label, depth: 0, type: "dir", size: null, kind: "root" });
    if (expanded.has(path)) walk(path, 1);
  }
  return rows;
}

export const parent = (path: string) => path.split("/").slice(0, -1).join("/");
export const baseName = (path: string) => path.split("/").at(-1) ?? path;

/** Each path's shortest ending of whole folders that no other path in the list shares, so two index.html files read apart. A path in `folder`, the open task's, counts from there, since the folder's own name is an id. */
export function shortNames(paths: string[], folder?: string): Map<string, string> {
  const local = (path: string) => (folder && path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path);
  const endings = (path: string) =>
    path
      .split("/")
      .map((_, i, p) => p.slice(i).join("/"))
      .reverse();
  const uses = new Map<string, number>();
  for (const path of new Set(paths)) for (const e of endings(local(path))) uses.set(e, (uses.get(e) ?? 0) + 1);
  return new Map(paths.map((path) => [path, endings(local(path)).find((e) => uses.get(e) === 1) ?? local(path)]));
}

/** Where a file may be put: inside an app's folder, shared, a task's folder or another folder of a project. A project stands for its shared folder. */
export function holder(path: string): string | null {
  const n = path.split("/").length;
  if (n === 2 && !path.startsWith(`${APPS}/`)) return `${path}/shared`;
  return n >= 2 ? path : null;
}

/** Whether a row can be renamed, moved or copied: not a project, shared or task folder itself. */
export const movable = (row: Pick<Row, "kind">) => row.kind === "entry";

/** "report.pdf" becomes "report (2).pdf", for keeping both. */
export function numbered(name: string, n: number): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
}
