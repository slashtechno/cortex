// Sets a follow-up, a routine or a watch: a visible row under Scheduled. A one-off follow-up in this task is set at once; the rest asks.
import { z } from "zod";
import type { Timing } from "@cortex/shared";
import { defineTool } from "./spec.ts";

const Schema = z.object({
  title: z.string().min(1).max(80).describe("Short name, shown under Scheduled"),
  instruction: z.string().max(4000).describe("What to do when it runs; it is read without this conversation"),
  in_minutes: z.number().int().min(1).max(525_600).optional().describe("Run once, this many minutes from now"),
  at: z.string().optional().describe("Run once at this ISO 8601 time with its UTC offset, such as 2026-12-08T09:00:00+01:00"),
  every_minutes: z.number().int().min(5).max(525_600).optional().describe("Repeat this often"),
  cron: z.string().max(100).optional().describe("Repeat on this cron schedule, in the user's time zone"),
  source: z
    .object({ tool: z.string().min(1), args: z.record(z.string(), z.unknown()) })
    .optional()
    .describe("For a watch: a read call to repeat, such as web_fetch with a url"),
  filter: z.string().max(1000).optional().describe("For a watch: which new items to report, in plain words"),
  report_to: z.enum(["this_task", "new_task"]).optional().describe("Where it runs: this task (default for a one-off), or a new task each time, with the result posted on Home (default otherwise)"),
});

// A time with no offset would be read on the server's clock, which need not be the user's.
const OFFSET = /(Z|[+-]\d\d:?\d\d)$/i;

/** `clock`: the time now on the user's clock, said when a time cannot be read, since a model does not know it. */
function timingOf(a: z.infer<typeof Schema>, now: number, clock: () => string): Timing | string {
  const given = [a.in_minutes !== undefined, a.at !== undefined, a.every_minutes !== undefined, a.cron !== undefined].filter(Boolean).length;
  if (given !== 1) return "NOT SET: nothing was scheduled. Give exactly one of in_minutes, at, every_minutes or cron.";
  if (a.in_minutes !== undefined) return { kind: "once", at: now + a.in_minutes * 60_000 };
  if (a.at !== undefined) {
    const t = OFFSET.test(a.at.trim()) ? Date.parse(a.at.trim()) : Number.NaN;
    if (!Number.isFinite(t)) return `NOT SET: nothing was scheduled. at must be an ISO 8601 time with its UTC offset, such as 2026-12-08T09:00:00+01:00. It is now ${clock()}.`;
    return { kind: "once", at: t };
  }
  if (a.every_minutes !== undefined) return { kind: "every", minutes: a.every_minutes };
  return { kind: "cron", expr: a.cron! };
}

const once = (a: z.infer<typeof Schema>) => a.in_minutes !== undefined || a.at !== undefined;
/** Whether it runs in this task: the tool's default for a one-off with no source. */
const runsHere = (a: z.infer<typeof Schema>) => (a.report_to ? a.report_to === "this_task" : once(a) && !a.source);

const when = (a: z.infer<typeof Schema>) => (a.in_minutes !== undefined ? `in ${a.in_minutes} min` : (a.at ?? (a.every_minutes !== undefined ? `every ${a.every_minutes} min` : `cron ${a.cron}`)));

export const schedule = defineTool({
  name: "schedule",
  description:
    "Schedule work for later: a one-off follow-up, a repeating routine, or a watch that re-reads a source and reports new items that match a filter. It shows under Scheduled. A one-off follow-up in this task is set at once; anything repeating, a watch, or a new task asks the user first. A watch with an empty instruction posts its matches to Home without a run.",
  schema: Schema,
  // A routine's run creating more schedules compounds; only chat tasks may.
  kinds: ["chat"],
  // A follow-up only wakes this task, whose gate still weighs everything the woken run does.
  gate: (a) => ({ kind: runsHere(a) && once(a) && !a.source ? "followUp" : "always", summary: `schedule: ${a.title} (${when(a)})` }),
  async run(a, ctx) {
    const timing = timingOf(a, Date.now(), ctx.services.schedules.clock);
    if (typeof timing === "string") return { ok: false, output: timing };
    const here = runsHere(a);
    const taskId = ctx.task.id;
    try {
      const w = ctx.services.schedules.create(
        {
          title: a.title,
          instruction: a.instruction,
          filter: a.filter ?? "",
          timing,
          source: a.source ?? null,
          ...(here ? { targetTaskId: taskId } : {}),
          projectId: ctx.task.projectId,
        },
        { createdBy: "agent", originTaskId: ctx.task.id },
      );
      return { ok: true, output: `Set ${w.kind} ${w.id} "${w.title}": ${w.timingText}${w.nextAt ? `, next at ${new Date(w.nextAt).toISOString()}` : ""}.` };
    } catch (e) {
      return { ok: false, output: `NOT SET: nothing was scheduled. ${e instanceof Error ? e.message : String(e)}` };
    }
  },
});
