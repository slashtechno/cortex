// Lets the agent create a recurring job itself, not just a human via the
// Schedule page — createJob (scheduler/jobs.ts) already existed but had no
// tool wired to it, same "exists, unreachable" gap as propose_skill had.
// Gated (own capability bucket, not null): granting yourself unsupervised
// recurring runs is a real-world effect worth one approval, same reasoning
// as workspace_exec.
import { z } from "zod";
import type { ToolDef } from "../run/loop.ts";
import { currentSessionId } from "../run/context.ts";
import { getSession } from "../db/sessions.ts";
import { createJob } from "../scheduler/jobs.ts";

const scheduleTaskSchema = z.object({
  name: z.string(),
  cron: z.string(),
  goal: z.string(),
});

export const scheduleTaskTool: ToolDef = {
  name: "schedule_task",
  description:
    "Schedule a recurring autonomous task: on the given cron schedule, a fresh session runs with `goal` " +
    "as its instruction. The new session runs at THIS session's current mode — it will not exceed the " +
    "permissions you have right now. Args: name (string), cron (string, standard 5-field cron expression), " +
    "goal (string, the instruction the future session receives).",
  inputSchema: scheduleTaskSchema,
  capability: "schedule_task",
  execute: async (args: unknown) => {
    const { name, cron, goal } = scheduleTaskSchema.parse(args);
    const session = getSession(currentSessionId());
    const job = createJob({ name, cron, goal, provider: session?.provider, model: session?.model, mode: session?.mode });
    return { id: job.id, name: job.name, nextRunAt: job.nextRunAt, mode: job.mode };
  },
};
