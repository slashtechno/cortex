import { useCallback, useEffect, useState } from "react";
import type { Project, Session } from "@cortex/shared";
import { api } from "./api.ts";

const REFRESH = "cortex:sessions-changed";
const POLL_MS = 4000;

/** Asks every list on screen to reload now, after something changed it. */
export function invalidateSessions() {
  window.dispatchEvent(new Event(REFRESH));
}

function usePolled<T>(load: () => Promise<T>, initial: T): [T, () => void] {
  const [value, setValue] = useState<T>(initial);
  const refresh = useCallback(() => {
    load()
      .then(setValue)
      .catch(() => {
        // Offline: the last list stays until the next poll succeeds.
      });
  }, [load]);
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    window.addEventListener(REFRESH, refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener(REFRESH, refresh);
    };
  }, [refresh]);
  return [value, refresh];
}

const loadSessions = async () => {
  const r = await api.sessions.$get();
  if (!r.ok) throw new Error("sessions");
  return (await r.json()) as Session[];
};
const loadProjects = async () => {
  const r = await api.projects.$get();
  if (!r.ok) throw new Error("projects");
  return (await r.json()) as Project[];
};

export const useSessions = () => usePolled(loadSessions, [] as Session[]);
export const useProjects = () => usePolled(loadProjects, [] as Project[]);
