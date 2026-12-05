// React bindings over the framework-free client and stream.
import { useEffect, useState } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { openStream, type StreamState } from "./stream.ts";
import { api } from "./api.ts";

/** Which queries a changed row touches. Activity shows runs, jobs and ports, so it follows tasks and jobs. */
const TOUCHES: Record<string, string[]> = { task: ["tasks", "activity"], job: ["activity"], project: ["projects", "tasks", "files"], file: ["files", "trash", "preview"] };
const timers = new Map<string, ReturnType<typeof setTimeout>>();

// A streaming run changes its task many times a second; refetch each list at most every 300 ms.
function invalidate(qc: QueryClient, resource: string) {
  for (const key of TOUCHES[resource] ?? [`${resource}s`]) {
    if (timers.has(key)) continue;
    timers.set(key, setTimeout(() => (timers.delete(key), void qc.invalidateQueries({ queryKey: [key] })), 300));
  }
}

/** The open task's live view; list queries are invalidated by the same connection. */
export function useLive(taskId: string | null): StreamState {
  const qc = useQueryClient();
  const [state, setState] = useState<StreamState>({ view: null, connected: false });
  useEffect(() => {
    setState({ view: null, connected: false });
    return openStream({
      taskId,
      onView: setState,
      onChanged: (resource) => invalidate(qc, resource),
      onDrop: () => void api.auth().then((a) => !a.signedIn && qc.setQueryData(["auth"], a), () => {}),
    });
  }, [taskId, qc]);
  return state;
}

const DEFAULT_MODEL = "cortex.defaultModel";
export const defaultModel = {
  get: () => localStorage.getItem(DEFAULT_MODEL),
  set: (id: string) => localStorage.setItem(DEFAULT_MODEL, id),
};
