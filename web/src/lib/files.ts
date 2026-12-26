// Paths of projects, tasks and apps in the workspace, read back into their owners, and the tree flattened into rows for a virtual list.
import { APPS, PROJECTS, projectFolder, TASKS, taskFolder, type FileEntry, type ProjectSummary, type TaskSummary } from "@cortex/shared";
import { ownershipPath, projectLabel, ROOT, taskTitle } from "./ownership.ts";

export type Row = { path: string; name: string; label: string; depth: number; type: FileEntry["type"]; size: number | null; kind: "root" | "task" | "shared" | "entry"; taskId?: string };

export function filePath(path: string, projects: ProjectSummary[], tasks: TaskSummary[]): string {
  const [root, owner, ...rest] = path.split("/");
  const file = rest.join("/");
  if (root === APPS) return [ROOT, "Apps", owner, ...rest].filter(Boolean).join(" / ");
  if (root === TASKS) {
    // A deleted task's folder has only its id to go by.
    if (!tasks.some((t) => t.id === owner)) return [ROOT, "Deleted task", ...rest].join(" / ");
    return ownershipPath(projects, tasks, { taskId: owner, file });
  }
  const project = projects.find((p) => p.slug === owner);
  // A deleted project's items in Trash keep their folder names.
  return project ? ownershipPath(projects, tasks, { projectId: project.id, file }) : [ROOT, owner, ...rest].join(" / ");
}

/** The rows that hold a path, so it can be revealed: its folders, and for a task's file the project the task is shown in. */
export function ancestors(path: string, projects: ProjectSummary[], tasks: TaskSummary[]): string[] {
  const parts = path.split("/");
  const project = parts[0] === TASKS && projects.find((p) => p.id === tasks.find((t) => t.id === parts[1])?.projectId);
  const folders = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
  // `projects` and `tasks` themselves have no row.
  return [...(project ? [projectFolder(project.slug)] : []), ...folders.filter((p) => p !== PROJECTS && p !== TASKS)];
}

/** Depth-first rows of every expanded folder; listings not loaded yet show nothing below their folder. */
export function flatten(projects: ProjectSummary[], tasks: TaskSummary[], expanded: Set<string>, listing: (path: string) => FileEntry[] | undefined): Row[] {
  const rows: Row[] = [];
  const folder = (row: Omit<Row, "type" | "size">) => {
    rows.push({ ...row, type: "dir", size: null });
    if (expanded.has(row.path)) walk(row.path, row.depth + 1);
  };
  const walk = (dir: string, depth: number) => {
    for (const e of listing(dir) ?? []) {
      const path = `${dir}/${e.name}`;
      const kind = depth === 1 && dir !== APPS && e.name === "shared" ? "shared" : "entry";
      if (e.type === "dir") folder({ path, name: e.name, label: e.name, depth, kind });
      else rows.push({ path, name: e.name, label: e.name, depth, type: e.type, size: e.size, kind });
    }
  };
  // A task without a folder has made no files.
  const made = new Set(listing(TASKS)?.map((e) => e.name));
  for (const p of projects) {
    const path = projectFolder(p.slug);
    folder({ path, name: p.slug, label: projectLabel(p), depth: 0, kind: "root" });
    if (expanded.has(path))
      for (const t of tasks)
        if (t.projectId === p.id && made.has(t.id)) folder({ path: taskFolder({ id: t.id, parentId: null }), name: t.id, label: taskTitle(t), depth: 1, kind: "task", taskId: t.id });
  }
  folder({ path: APPS, name: APPS, label: "Apps", depth: 0, kind: "root" });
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

/** Where a file may be put: the folder of an app or a task, shared or another folder of a project. A project stands for its shared folder. */
export function holder(path: string): string | null {
  const n = path.split("/").length;
  if (n === 2 && path.startsWith(`${PROJECTS}/`)) return `${path}/shared`;
  return n >= 2 ? path : null;
}

/** Whether a row can be renamed, moved or copied: not a project, shared or task folder itself. */
export const movable = (row: Pick<Row, "kind">) => row.kind === "entry";

/** "report.pdf" becomes "report (2).pdf", for keeping both. */
export function numbered(name: string, n: number): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
}
