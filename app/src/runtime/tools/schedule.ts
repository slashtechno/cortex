// Scheduling tools. A proposed task does nothing until a person approves it on the Schedule page.
import { z } from "zod";
import { setHeartbeat } from "../../db/heartbeat.ts";
import { getSession } from "../../db/sessions.ts";
import { listJobs, proposeJob, proposeJobUpdate } from "../../scheduler/jobs.ts";
import type { ToolSpec } from "../toolSpec.ts";

const proposeSchema = z.object({
  name: z.string().describe("Short name shown on the Schedule page; must be unique"),
  cron: z.string().describe("Standard 5-field cron expression"),
  goal: z.string().describe("The instruction the future chat receives"),
  runOnce: z.boolean().optional().describe("Delete the task after it fires once; the cron still decides when"),
  allowedTools: z.array(z.string()).optional().describe("The only tools its runs may use; omit for every tool"),
});

const proposeScheduledTaskTool: ToolSpec<typeof proposeSchema> = {
  name: "propose_scheduled_task",
  description:
    "Propose a scheduled task: on the cron schedule a fresh chat runs with `goal` as its instruction, unattended. " +
    "It does nothing until the user approves it on the Schedule page. Runs keep this chat's approval mode and project.",
  schema: proposeSchema,
  run: async (a, ctx) => {
    const session = getSession(ctx.sessionId);
    const job = proposeJob({
      ...a,
      provider: session?.provider,
      model: session?.model,
      reasoningEffort: session?.reasoningEffort ?? undefined,
      mode: session?.mode,
      projectId: session?.projectId ?? undefined,
    });
    return { text: JSON.stringify({ id: job.id, name: job.name, status: job.status, runOnce: job.runOnce, allowedTools: job.allowedTools }) };
  },
};

const listScheduledTasksTool: ToolSpec = {
  name: "list_scheduled_tasks",
  description: "List every scheduled task: id, name, cron, goal, status (proposed, approved, deactivated), and next and last run.",
  schema: z.object({}),
  replay: "safe",
  run: async () => ({ text: JSON.stringify(listJobs()) }),
};

const updateSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  cron: z.string().optional(),
  goal: z.string().optional(),
  runOnce: z.boolean().optional(),
  allowedTools: z.array(z.string()).nullable().optional().describe("Replaces the list of allowed tools; null removes the restriction"),
});

const proposeJobUpdateTool: ToolSpec<typeof updateSchema> = {
  name: "propose_job_update",
  description:
    "Propose changes to an existing scheduled task (find its id with list_scheduled_tasks). Only the given fields change. " +
    "The task stops firing at once and waits for the user to approve it again. Rejecting the proposal deletes the task.",
  schema: updateSchema,
  run: async (a) => {
    const { id, ...updates } = a;
    const job = proposeJobUpdate(id, updates);
    return { text: JSON.stringify({ id: job.id, name: job.name, status: job.status }) };
  },
};

const heartbeatSchema = z.object({ enabled: z.boolean(), intervalMinutes: z.number().min(1).optional().describe("Minutes between wakeups; keeps the current value, 30 for a new heartbeat") });

const setHeartbeatTool: ToolSpec<typeof heartbeatSchema> = {
  name: "set_heartbeat",
  description:
    "Turn a recurring wakeup of THIS chat on or off. On the interval you get a \"continue\" turn in this same conversation with full memory of what you were doing. " +
    "Useful for monitoring or multi-step work that should keep going without a new message.",
  schema: heartbeatSchema,
  run: async (a, ctx) => {
    const s = setHeartbeat(ctx.sessionId, a);
    return { text: JSON.stringify({ heartbeatEnabled: s.heartbeatEnabled, intervalMinutes: s.heartbeatIntervalMinutes }) };
  },
};

export const scheduleTools: ToolSpec[] = [proposeScheduledTaskTool as ToolSpec, listScheduledTasksTool, proposeJobUpdateTool as ToolSpec, setHeartbeatTool as ToolSpec];
