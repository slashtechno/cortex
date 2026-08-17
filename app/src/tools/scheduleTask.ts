// capability: null, not gated — mirrors propose_skill exactly. A proposed task can't fire and
// can't be triggered on demand (tick.ts's triggerJob checks status === 'approved') until a
// human reviews and approves it on the Schedule page, so drafting one is as safe as drafting a
// skill proposal. propose_job_update extends this to existing tasks, same way re-proposing an
// existing skill name does. Approve/reject/deactivate/reactivate/permanent-delete are human-only,
// reached through routes/scheduler.ts, never agent tools — same split as skills' approve.ts.
import { z } from "zod";
import type { ToolDef } from "../run/loop.ts";
import { currentSessionId } from "../run/context.ts";
import { getSession } from "../db/sessions.ts";
import { proposeJob, proposeJobUpdate, listJobs } from "../scheduler/jobs.ts";

const proposeScheduledTaskSchema = z.object({
  name: z.string(),
  cron: z.string(),
  goal: z.string(),
  runOnce: z.boolean().optional(),
});

export const proposeScheduledTaskTool: ToolDef = {
  name: "propose_scheduled_task",
  description:
    "Propose a scheduled task for human review: on the given cron schedule, a fresh session runs with " +
    "`goal` as its instruction — but only once a human approves it on the Schedule page; it does nothing " +
    "until then. The approved task runs at THIS session's current mode — it will not exceed the " +
    "permissions you have right now. Args: name (string), cron (string, standard 5-field cron " +
    "expression), goal (string, the instruction the future session receives), runOnce (boolean, optional " +
    "— if true, the task deletes itself after firing once instead of recurring; the cron expression still " +
    "determines WHEN that one run happens).",
  inputSchema: proposeScheduledTaskSchema,
  capability: null,
  execute: async (args: unknown) => {
    const { name, cron, goal, runOnce } = proposeScheduledTaskSchema.parse(args);
    const session = getSession(currentSessionId());
    const job = proposeJob({
      name,
      cron,
      goal,
      runOnce,
      provider: session?.provider,
      model: session?.model,
      mode: session?.mode,
    });
    return { id: job.id, name: job.name, status: job.status, mode: job.mode, runOnce: job.runOnce };
  },
};

export const listScheduledTasksTool: ToolDef = {
  name: "list_scheduled_tasks",
  description:
    "List every scheduled task, not just ones you proposed — id, name, cron, goal, status " +
    "(proposed/approved/deactivated), and next/last run time.",
  inputSchema: z.object({}),
  capability: null,
  execute: async () => ({ jobs: listJobs() }),
};

const proposeJobUpdateSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  cron: z.string().optional(),
  goal: z.string().optional(),
  runOnce: z.boolean().optional(),
});

export const proposeJobUpdateTool: ToolDef = {
  name: "propose_job_update",
  description:
    "Propose changes to an EXISTING scheduled task (use list_scheduled_tasks to find its id) for human " +
    "review. Only the given fields change; omit a field to leave it as-is. An approved task drops " +
    "straight back to pending review and stops firing the moment this is called — it will not run again " +
    "until a human re-approves it. Rejecting the proposal deletes the task entirely, old version " +
    "included, not just the pending edit — reject only if the task should be gone for good. Args: id " +
    "(string, required), name/cron/goal (string, optional), runOnce (boolean, optional).",
  inputSchema: proposeJobUpdateSchema,
  capability: null,
  execute: async (args: unknown) => {
    const { id, ...updates } = proposeJobUpdateSchema.parse(args);
    const job = proposeJobUpdate(id, updates);
    return { id: job.id, name: job.name, status: job.status };
  },
};

export const scheduleTaskTools: ToolDef[] = [proposeScheduledTaskTool, listScheduledTasksTool, proposeJobUpdateTool];
