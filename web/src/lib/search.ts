// Task search as the palette and the composer's @ picker use it: debounced, cached per query and scope, and where a hit opens.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { TaskHit } from "@cortex/shared";
import { api } from "./api.ts";
import { useDebounced } from "./hooks.ts";

/** The task a hit names, at its message when it has one. */
export const hitHref = (h: Pick<TaskHit, "taskId" | "seq">) => `/t/${h.taskId}${h.seq === null ? "" : `#${h.seq}`}`;

/** Hits for what was typed, once typing pauses; the last results stay up while the next load. */
export function useTaskSearch(query: string, projectId: string | null) {
  const q = useDebounced(query.trim());
  const r = useQuery({ queryKey: ["search", q, projectId], queryFn: () => api.search(q, projectId), enabled: !!q, placeholderData: keepPreviousData });
  const typing = query.trim() !== q;
  // `stale`: the hits are for earlier text, so Enter must not open one.
  return { ...r, q, pending: typing || r.isFetching, stale: typing || r.isPlaceholderData };
}
