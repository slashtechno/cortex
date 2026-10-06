// trust: "sandboxed" like propose_skill: a proposed task can't fire until a human approves it on
// the Schedule page. Approve, reject, deactivate and delete are human-only (routes/scheduler.ts).
import { z } from "zod";
import type { ToolDef } from "../run/toolDef.ts";
import { currentSessionId } from "../run/context.ts";
import { getSession } from "../db/sessions.ts";
import { proposeJob, proposeJobUpdate, listJobs } from "../scheduler/jobs.ts";

const proposeScheduledTaskSchema = z.object({
  name: z.string(),
  cron: z.string(),
  goal: z.string(),
  runOnce: z.boolean().optional(),
  allowedTools: z.array(z.string()).optional(),
});

export const proposeScheduledTaskTool: ToolDef = {
  name: "propose_scheduled_task",
  description:
    "Propose a scheduled task for human review: on the given cron schedule, a fresh session runs with " +
    "`goal` as its instruction — but only once a human approves it on the Schedule page; it does nothing " +
    "until then. Args: name (string), cron (string, standard 5-field cron " +
    "expression), goal (string, the instruction the future session receives), runOnce (boolean, optional " +
    "— if true, the task deletes itself after firing once instead of recurring; the cron expression still " +
    "determines WHEN that one run happens), allowedTools (array of tool names, optional — the only tools " +
    "the task's runs may use; omit for every tool. Prefer listing just what the task needs.",
  inputSchema: proposeScheduledTaskSchema,
  trust: "sandboxed",
  execute: async (args: unknown) => {
    const { name, cron, goal, runOnce, allowedTools } = proposeScheduledTaskSchema.parse(args);
    const session = getSession(currentSessionId());
    const job = proposeJob({
      name,
      cron,
      goal,
      runOnce,
      allowedTools,
      provider: session?.provider,
      model: session?.model,
      reasoningEffort: session?.reasoningEffort ?? undefined,
    });
    return { id: job.id, name: job.name, status: job.status, runOnce: job.runOnce, allowedTools: job.allowedTools };
  },
};

export const listScheduledTasksTool: ToolDef = {
  name: "list_scheduled_tasks",
  description:
    "List every scheduled task, not just ones you proposed — id, name, cron, goal, status " +
    "(proposed/approved/deactivated), and next/last run time.",
  inputSchema: z.object({}),
  trust: "sandboxed",
  execute: async () => ({ jobs: listJobs() }),
};

const proposeJobUpdateSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  cron: z.string().optional(),
  goal: z.string().optional(),
  runOnce: z.boolean().optional(),
  allowedTools: z.array(z.string()).nullable().optional(),
});

export const proposeJobUpdateTool: ToolDef = {
  name: "propose_job_update",
  description:
    "Propose changes to an EXISTING scheduled task (use list_scheduled_tasks to find its id) for human " +
    "review. Only the given fields change; omit a field to leave it as-is. An approved task drops " +
    "straight back to pending review and stops firing the moment this is called — it will not run again " +
    "until a human re-approves it. Rejecting the proposal deletes the task entirely, old version " +
    "included, not just the pending edit — reject only if the task should be gone for good. Args: id " +
    "(string, required), name/cron/goal (string, optional), runOnce (boolean, optional), allowedTools " +
    "(array of tool names, or null for every tool, optional).",
  inputSchema: proposeJobUpdateSchema,
  trust: "sandboxed",
  execute: async (args: unknown) => {
    const { id, ...updates } = proposeJobUpdateSchema.parse(args);
    const job = proposeJobUpdate(id, updates);
    return { id: job.id, name: job.name, status: job.status };
  },
};

export const scheduleTaskTools: ToolDef[] = [proposeScheduledTaskTool, listScheduledTasksTool, proposeJobUpdateTool];
