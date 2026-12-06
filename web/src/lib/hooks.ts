// React bindings over the framework-free client and stream.
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { openStream, type StreamState } from "./stream.ts";
import { api } from "./api.ts";

/** Which queries a changed row touches. Activity shows runs, jobs and ports, so it follows tasks and jobs. */
const TOUCHES: Record<string, string[]> = {
  task: ["tasks", "activity"],
  job: ["activity", "apps"],
  project: ["projects", "tasks", "files"],
  file: ["files", "trash", "preview"],
  staged: ["staged"],
  provider: ["providers", "models", "choices", "setup"],
  models: ["models", "choices", "setup"],
  connection: ["connections"],
  action: ["needs", "staged"],
  wake: ["wakes"],
  note: ["memory"],
  push: ["push", "updates"],
  backup: ["storage", "about"],
  access: ["access", "about", "update-notice"],
};
const timers = new Map<string, ReturnType<typeof setTimeout>>();

// A streaming run changes its task many times a second; refetch each list at most every 300 ms.
function invalidate(qc: QueryClient, resource: string) {
  for (const key of TOUCHES[resource] ?? [`${resource}s`]) {
    if (timers.has(key)) continue;
    timers.set(
      key,
      setTimeout(() => (timers.delete(key), void qc.invalidateQueries({ queryKey: [key] })), 300),
    );
  }
}

/** The open task's live view; list queries are invalidated by the same connection. */
export function useLive(taskId: string | null): StreamState & { loadEarlier: () => Promise<void> } {
  const qc = useQueryClient();
  const [state, setState] = useState<StreamState>({ view: null, connected: false });
  const stream = useRef<ReturnType<typeof openStream> | null>(null);
  useEffect(() => {
    setState({ view: null, connected: false });
    const s = openStream({
      taskId,
      onView: setState,
      onChanged: (resource) => invalidate(qc, resource),
      onDrop: () =>
        void api.auth().then(
          (a) => !a.signedIn && qc.setQueryData(["auth"], a),
          () => {},
        ),
    });
    stream.current = s;
    return () => s.close();
  }, [taskId, qc]);
  const loadEarlier = useCallback(async () => {
    const first = state.view?.items[0];
    if (!taskId || !first || !state.view?.earlier) return;
    stream.current?.prepend(await api.itemsBefore(taskId, first.seq));
  }, [taskId, state.view]);
  return { ...state, loadEarlier };
}

/** Whether a media query matches now, kept current. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const change = () => setOn(m.matches);
    change();
    m.addEventListener("change", change);
    return () => m.removeEventListener("change", change);
  }, [query]);
  return on;
}
