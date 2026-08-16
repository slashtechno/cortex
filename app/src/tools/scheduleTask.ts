// Gated (own capability bucket, not null): granting yourself unsupervised recurring
// runs is a real-world effect worth one approval, same reasoning as workspace_exec.
// list/update/delete are unscoped — they operate on ANY job, not just ones the
// current session created, same trust level as the human-facing Schedule page
// (single-user personal app, no per-job ownership to enforce).
import { z } from "zod";
import type { ToolDef } from "../run/loop.ts";
import { currentSessionId } from "../run/context.ts";
import { getSession } from "../db/sessions.ts";
import { createJob, listJobs, updateJob, deleteJob } from "../scheduler/jobs.ts";

const scheduleTaskSchema = z.object({
  name: z.string(),
  cron: z.string(),
  goal: z.string(),
  runOnce: z.boolean().optional(),
});

export const scheduleTaskTool: ToolDef = {
  name: "schedule_task",
  description:
    "Schedule a task: on the given cron schedule, a fresh session runs with `goal` as its instruction. " +
    "The new session runs at THIS session's current mode — it will not exceed the permissions you have " +
    "right now. Args: name (string), cron (string, standard 5-field cron expression), goal (string, the " +
    "instruction the future session receives), runOnce (boolean, optional — if true, the task deletes " +
    "itself after firing once instead of recurring; the cron expression still determines WHEN that one run happens).",
  inputSchema: scheduleTaskSchema,
  capability: "schedule_task",
  execute: async (args: unknown) => {
    const { name, cron, goal, runOnce } = scheduleTaskSchema.parse(args);
    const session = getSession(currentSessionId());
    const job = createJob({
      name,
      cron,
      goal,
      runOnce,
      provider: session?.provider,
      model: session?.model,
      mode: session?.mode,
    });
    return { id: job.id, name: job.name, nextRunAt: job.nextRunAt, mode: job.mode, runOnce: job.runOnce };
  },
};

export const listScheduledTasksTool: ToolDef = {
  name: "list_scheduled_tasks",
  description: "List every scheduled task, not just ones you created — id, name, cron, goal, enabled state, and next/last run time.",
  inputSchema: z.object({}),
  capability: "schedule_task",
  execute: async () => ({ jobs: listJobs() }),
};

const updateScheduledTaskSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  cron: z.string().optional(),
  goal: z.string().optional(),
  enabled: z.boolean().optional(),
});

export const updateScheduledTaskTool: ToolDef = {
  name: "update_scheduled_task",
  description:
    "Update a scheduled task by id (from list_scheduled_tasks) — any task, not just ones you created. " +
    "Only the fields passed change; changing cron recomputes the next run time. Whether a task runs once " +
    "or recurs can't be changed after creation — create a new task instead. " +
    "Args: id (string), name/cron/goal (string, optional), enabled (boolean, optional).",
  inputSchema: updateScheduledTaskSchema,
  capability: "schedule_task",
  execute: async (args: unknown) => {
    const { id, ...updates } = updateScheduledTaskSchema.parse(args);
    const job = updateJob(id, updates);
    return { id: job.id, name: job.name, nextRunAt: job.nextRunAt, enabled: job.enabled };
  },
};

const deleteScheduledTaskSchema = z.object({ id: z.string() });

export const deleteScheduledTaskTool: ToolDef = {
  name: "delete_scheduled_task",
  description: "Permanently delete a scheduled task by id (from list_scheduled_tasks) — any task, not just ones you created.",
  inputSchema: deleteScheduledTaskSchema,
  capability: "schedule_task",
  execute: async (args: unknown) => {
    const { id } = deleteScheduledTaskSchema.parse(args);
    const deleted = deleteJob(id);
    return { deleted };
  },
};

export const scheduleTaskTools: ToolDef[] = [
  scheduleTaskTool,
  listScheduledTasksTool,
  updateScheduledTaskTool,
  deleteScheduledTaskTool,
];
