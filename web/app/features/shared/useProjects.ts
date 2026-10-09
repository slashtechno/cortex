import { useEffect, useState } from "react";
import type { Project } from "@cortex/shared";
import { api } from "../../lib/api.ts";

/** Every project, archived ones included; callers filter. Empty until loaded or when offline. */
export function useProjects() {
  const [projects, setProjects] = useState<Project[]>([]);
  useEffect(() => {
    let cancelled = false;
    api.projects
      .$get()
      .then(async (r) => {
        if (r.ok && !cancelled) setProjects((await r.json()) as Project[]);
      })
      .catch(() => {
        // Offline: pickers show only "No project"; the page's own requests report the error.
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return projects;
}
