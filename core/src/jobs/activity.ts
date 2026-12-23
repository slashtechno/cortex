// What runs in the background, as Tasks shows it: jobs, and the ports tasks listen on mapped to their jobs.
import type { Activity, ListenerSummary } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Box } from "../ports/box.ts";

export async function activity(store: Store, box: Box): Promise<Omit<Activity, "listeners"> & { listeners: Omit<ListenerSummary, "url">[] }> {
  const titles = new Map(store.tasks().map((t) => [t.id, t.title]));
  const jobs = store.jobs().map((j) => ({
    id: j.id,
    taskId: j.taskId,
    taskTitle: (j.taskId && titles.get(j.taskId)) || "",
    command: j.command,
    state: j.state,
    name: j.keep ? j.name : null,
  }));
  const ids = new Set(jobs.map((j) => j.id));
  let listeners: Omit<ListenerSummary, "url">[] = [];
  let listenersError: string | undefined;
  try {
    // Only ports a task started, never the box daemon's own.
    listeners = (await box.listeners())
      .filter((l) => l.owner)
      .map((l) => ({
        port: l.port,
        address: l.address,
        taskId: l.owner && titles.has(l.owner.taskId) ? l.owner.taskId : null,
        jobId: l.owner?.jobId && ids.has(l.owner.jobId) ? l.owner.jobId : null,
      }));
  } catch (e) {
    listenersError = e instanceof Error ? e.message : String(e);
  }
  return { jobs, listeners, ...(listenersError ? { listenersError } : {}) };
}
