// The file tree as rows: every expanded folder's listing, loaded on demand and flattened under its project.
import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import { api, ApiError } from "../../lib/api.ts";
import { flatten } from "../../lib/files.ts";
import { useProjects, useTasks } from "../../lib/ownership.ts";

export function useFileRows(expanded: Set<string>) {
  const projects = useProjects();
  const tasks = useTasks();
  const open = [...expanded];
  const lists = useQueries({ queries: open.map((path) => ({ queryKey: ["files", path], queryFn: () => api.files(path), retry: false })) });
  const byPath = new Map(open.map((p, i) => [p, lists[i]!]));
  const rows = useMemo(
    () => flatten(projects.data ?? [], tasks.data ?? [], expanded, (p) => byPath.get(p)?.data?.entries),
    // Listings are read through byPath; the joined update times change when any of them loads.
    [projects.data, tasks.data, expanded, lists.map((l) => l.dataUpdatedAt).join()],
  );
  const errors = lists.flatMap((l, i) => (l.error instanceof Error && !(l.error instanceof ApiError && l.error.status === 404) ? [`${open[i]}: ${l.error.message}`] : []));
  const isEmpty = (path: string) => byPath.get(path)?.data?.entries.length === 0;
  return { rows, errors, isEmpty, projects: projects.data ?? [], tasks: tasks.data ?? [] };
}

/** Collapsing a folder also forgets what was open inside it. */
export const toggled = (expanded: Set<string>, path: string) => (expanded.has(path) ? new Set([...expanded].filter((x) => x !== path && !x.startsWith(`${path}/`))) : new Set([...expanded, path]));
