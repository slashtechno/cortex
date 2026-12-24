// What tasks keep running: apps, for the user to open, and background commands, for the agent to check on.
import type { To } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api, loadError } from "./api.ts";
import { rootOf, useTasks } from "./ownership.ts";

// Both change without a task event, so they are read again while shown.
const REFRESH_MS = 15_000;

export const useApps = () => useQuery({ queryKey: ["apps"], queryFn: api.apps, refetchInterval: REFRESH_MS });
export const useCommands = () => useQuery({ queryKey: ["jobs"], queryFn: api.jobs, refetchInterval: REFRESH_MS });

/** A task's apps and running commands, with its child tasks'. */
export function useRunning(taskId: string) {
  const root = rootOf(useTasks().data ?? []);
  const apps = useApps();
  const commands = useCommands();
  const here = (j: { taskId: string | null }) => j.taskId === taskId || root(j.taskId) === taskId;
  return { apps: apps.data?.filter(here) ?? [], commands: commands.data?.filter(here) ?? [], error: loadError(apps) ?? loadError(commands) };
}

/** Where a job was started in its task's conversation. `search`: the page's own, to keep its panel open. */
export const startedAt = (job: { id: string; taskId: string | null }, search = ""): To => ({ pathname: `/t/${job.taskId}`, search, hash: job.id });
