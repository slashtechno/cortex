// React bindings over the framework-free client and stream.
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { openStream, type StreamState } from "./stream.ts";

/** The open task's live view; list queries are invalidated by the same connection. */
export function useLive(taskId: string | null): StreamState {
  const qc = useQueryClient();
  const [state, setState] = useState<StreamState>({ view: null, connected: false });
  useEffect(() => {
    setState({ view: null, connected: false });
    return openStream({ taskId, onView: setState, onChanged: (resource) => qc.invalidateQueries({ queryKey: [`${resource}s`] }) });
  }, [taskId, qc]);
  return state;
}

const DEFAULT_MODEL = "cortex.defaultModel";
export const defaultModel = {
  get: () => localStorage.getItem(DEFAULT_MODEL),
  set: (id: string) => localStorage.setItem(DEFAULT_MODEL, id),
};
