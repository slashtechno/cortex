// What tasks keep running: apps, for the user to open, and background commands, for the agent to check on.
import { useQuery } from "@tanstack/react-query";
import { api, loadError } from "./api.ts";
import { rootOf, useTasks } from "./ownership.ts";

// Whether an app answers is asked of the box, which reports no change, so it is read again while shown.
const APPS_MS = 15_000;

export const useApps = () => useQuery({ queryKey: ["apps"], queryFn: api.apps, refetchInterval: APPS_MS });
export const useCommands = () => useQuery({ queryKey: ["jobs"], queryFn: api.jobs });

/** A task's apps and running commands, with its child tasks'. */
export function useRunning(taskId: string) {
  const root = rootOf(useTasks().data ?? []);
  const apps = useApps();
  const commands = useCommands();
  const here = (j: { taskId: string | null }) => j.taskId === taskId || root(j.taskId) === taskId;
  return { apps: apps.data?.filter(here) ?? [], commands: commands.data?.filter(here) ?? [], error: loadError(apps) ?? loadError(commands) };
}
