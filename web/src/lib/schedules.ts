// Every schedule, and those a task has to do with.
import { useQuery } from "@tanstack/react-query";
import type { ScheduleSummary } from "@cortex/shared";
import { api } from "./api.ts";
import { useTasks } from "./ownership.ts";

export const useSchedules = () => useQuery({ queryKey: ["schedules"], queryFn: api.schedules });

/** The schedules a task set or suggested, those that continue it, and the one that started it; none until loaded. */
export function useTaskSchedules(taskId: string): ScheduleSummary[] {
  const from = useTasks().data?.find((t) => t.id === taskId)?.scheduleId;
  return (useSchedules().data ?? []).filter((w) => w.originTaskId === taskId || w.targetTaskId === taskId || w.id === from);
}
