// The file tree as rows: every expanded folder's listing, loaded on demand and flattened under its project.
import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import { api, ApiError, loadError } from "../../lib/api.ts";
import { filePath, flatten } from "../../lib/files.ts";
import { TASKS } from "@cortex/shared";
import { useProjects, useTasks } from "../../lib/ownership.ts";

export function useFileRows(expanded: Set<string>) {
  const projects = useProjects();
  const tasks = useTasks();
  // Which tasks have a folder, for the ones shown under each project.
  const open = [TASKS, ...expanded];
  const lists = useQueries({ queries: open.map((path) => ({ queryKey: ["files", path], queryFn: () => api.files(path), retry: false })) });
  const byPath = new Map(open.map((p, i) => [p, lists[i]!]));
  const rows = useMemo(
    () => flatten(projects.data ?? [], tasks.data ?? [], expanded, (p) => byPath.get(p)?.data?.entries),
    // Listings are read through byPath; the joined update times change when any of them loads.
    [projects.data, tasks.data, expanded, lists.map((l) => l.dataUpdatedAt).join()],
  );
  // One line per cause, since an outage fails every open folder alike; a folder that fails alone is named.
  const failed = new Map<string, string[]>();
  open.forEach((path, i) => {
    const e = loadError(lists[i]!);
    if (e && !(e instanceof ApiError && e.status === 404)) failed.set(e.message, [...(failed.get(e.message) ?? []), path]);
  });
  const errors = [...failed].map(([message, paths]) => (paths.length === 1 ? `${filePath(paths[0]!, projects.data ?? [], tasks.data ?? [])}: ${message}` : message));
  const noteFor = (path: string) => {
    const l = byPath.get(path);
    return l?.isPending ? "Loading" : l?.data?.entries.length === 0 ? "Empty" : undefined;
  };
  return { rows, errors, noteFor, projects: projects.data ?? [], tasks: tasks.data ?? [] };
}

/** Collapsing a folder also forgets what was open inside it, but for a project's tasks. */
export const toggled = (expanded: Set<string>, path: string) => (expanded.has(path) ? new Set([...expanded].filter((x) => x !== path && !x.startsWith(`${path}/`))) : new Set([...expanded, path]));
