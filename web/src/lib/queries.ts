// The app's one query cache, so screens and plain functions read the same data, and which of its queries each kind of change touches.
import { QueryClient } from "@tanstack/react-query";
import type { Resource } from "@cortex/shared";

// `always`: core may be on this machine or network, so a browser that calls itself offline still asks it.
export const queries = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, retry: 1, networkMode: "always" }, mutations: { networkMode: "always" } } });

/** Asks again until the first answer, so a page opened while core restarts loads once it is back. */
export const untilAnswered = (q: { state: { data: unknown } }) => (q.state.data === undefined ? 5_000 : false);

/** Which queries a changed row touches, told by the live stream or by the action that changed it. */
export const TOUCHES: Record<Resource, string[]> = {
  // "Needs you" names each task and lists failed runs, so a rename, a delete or a run's end changes it.
  // A deleted task clears the schedule rows that linked to it. Search is left out: hits that reload under the reader move what Enter opens.
  task: ["tasks", "jobs", "needs", "updates", "searchIndex", "schedules"],
  // A job writes files as it runs, and only foreground calls report the files they changed.
  job: ["jobs", "apps", "files", "preview"],
  // Schedules, memories, connections and apps go with a deleted project.
  project: ["projects", "tasks", "files", "needs", "schedules", "memories", "connections", "apps"],
  file: ["files", "trash", "preview"],
  provider: ["providers", "models", "choices", "setup"],
  models: ["models", "choices", "setup", "searchIndex"],
  index: ["searchIndex"],
  connection: ["connections"],
  action: ["needs"],
  // A schedule that fails, or succeeds again, changes Needs you; a deleted one leaves its updates unlinked.
  schedule: ["schedules", "needs", "updates"],
  memory: ["memories", "needs"],
  skill: ["skillSuggestions", "builtinSkills", "skills", "needs"],
  rule: ["rules"],
  variable: ["variables"],
  // Schedule texts and previews are written in the zone on the server.
  zone: ["timezone", "schedules", "schedule"],
  backup: ["storage", "about"],
  access: ["access", "about"],
};

/** After an action that changed several lists: reads again those on screen, and settles once they have. */
export const refresh = (...changed: Resource[]) => Promise.all([...new Set(changed.flatMap((r) => TOUCHES[r]))].map((key) => queries.invalidateQueries({ queryKey: [key] })));
