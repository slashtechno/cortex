// Sets a follow-up, a routine or a watch: a visible row under Scheduled. A one-off follow-up in this task starts at once; the rest waits for the user to start it.
import { parseAbsolute } from "@internationalized/date";
import { z } from "zod";
import { MAX_EVERY, MAX_FILTER, MAX_INSTRUCTION, MAX_TITLE, continuesHere, type ScheduleInput, type Timing } from "@cortex/shared";
import type { Task } from "../store/index.ts";
import { defineTool } from "./spec.ts";

const Schema = z.object({
  title: z.string().min(1).max(MAX_TITLE).describe("Short name, shown under Scheduled"),
  instruction: z.string().max(MAX_INSTRUCTION).describe("What to do when it runs, read without this conversation; prefer web_fetch to commands"),
  in_minutes: z.number().int().min(1).max(525_600).optional().describe("Run once, this many minutes from now"),
  at: z.string().optional().describe("Run once at this ISO 8601 time with UTC offset"),
  every_minutes: z.number().int().min(1).max(MAX_EVERY).optional().describe("Repeat this often"),
  cron: z.string().max(100).optional().describe("Repeat on this cron schedule, in the user's time zone"),
  source: z
    .object({ tool: z.string().min(1), args: z.record(z.string(), z.unknown()) })
    .optional()
    .describe("For a watch: a read call to repeat, such as web_fetch with a url"),
  filter: z.string().max(MAX_FILTER).optional().describe("For a watch: which new items to report, in plain words"),
});

/** An ISO time with Z or an offset; NaN without one, which would be read on the server's clock, not the user's. */
const instant = (s: string) => {
  try {
    return parseAbsolute(s.trim().replace(" ", "T"), "UTC").toDate().getTime();
  } catch {
    return Number.NaN;
  }
};

/** `clock`: the time now on the user's clock, quoted back when a time cannot be read. */
function timingOf(a: z.infer<typeof Schema>, now: number, clock: () => string): Timing | string {
  const repeats = [a.every_minutes, a.cron].filter((x) => x !== undefined).length;
  const starts = [a.in_minutes, a.at].filter((x) => x !== undefined).length;
  // A repeat with a start time as well is read as the repeat, as the gate reads it: models often pair a cron with its first run.
  if (repeats > 1 || (!repeats && starts !== 1)) return "Give exactly one of in_minutes, at, every_minutes or cron.";
  if (repeats) return a.every_minutes !== undefined ? { kind: "every", minutes: a.every_minutes } : { kind: "cron", expr: a.cron! };
  if (a.in_minutes !== undefined) return { kind: "once", at: now + a.in_minutes * 60_000 };
  if (a.at !== undefined) {
    const t = instant(a.at);
    if (!Number.isFinite(t)) return `at must be an ISO 8601 time with its UTC offset, such as 2026-12-08T09:00:00+01:00. It is now ${clock()}.`;
    return { kind: "once", at: t };
  }
  return "Give exactly one of in_minutes, at, every_minutes or cron.";
}

/** The schedule the call asks for, or why its timing cannot be read. */
function inputOf(a: z.infer<typeof Schema>, task: Task, clock: () => string): ScheduleInput | string {
  const timing = timingOf(a, Date.now(), clock);
  if (typeof timing === "string") return timing;
  return {
    title: a.title,
    instruction: a.instruction,
    filter: a.filter ?? "",
    timing,
    source: a.source ?? null,
    ...(continuesHere(a) ? { targetTaskId: task.id } : {}),
    projectId: task.projectId,
  };
}

const when = (a: z.infer<typeof Schema>) =>
  a.every_minutes !== undefined ? `every ${a.every_minutes} min` : a.cron !== undefined ? `cron ${a.cron}` : a.in_minutes !== undefined ? `in ${a.in_minutes} min` : String(a.at);

export const schedule = defineTool({
  name: "schedule",
  description:
    "Schedule later work: a one-off follow-up continues this task; a repeating routine, or a watch that re-reads a source and runs only on new items matching a filter, runs in a new task each time, shown on Home with a notification. Runs are unattended: reads run, but commands and writes wait for the user. A watch with an empty instruction lists matches without a run.",
  schema: Schema,
  // A routine's run creating more schedules compounds; only chat tasks may.
  kinds: ["chat"],
  // A follow-up only wakes this task, whose gate still weighs everything the woken run does; the rest are suggestions.
  gate: (a) => ({ kind: "suggest", summary: `schedule: ${a.title} (${when(a)})` }),
  check(a, ctx) {
    const i = inputOf(a, ctx.task, ctx.services.schedules.clock);
    return typeof i === "string" ? i : ctx.services.schedules.check(i);
  },
  async run(a, ctx) {
    const i = inputOf(a, ctx.task, ctx.services.schedules.clock);
    if (typeof i === "string") return { ok: false, output: `NOT SET: nothing was scheduled. ${i}` };
    try {
      const w = ctx.services.schedules.create(i, { createdBy: "agent", originTaskId: ctx.task.id });
      return {
        ok: true,
        output: w.enabled
          ? `Set ${w.kind} ${w.id} "${w.title}": ${w.timingText}${w.nextAt ? `, next at ${new Date(w.nextAt).toISOString()}` : ""}.`
          : `Suggested ${w.kind} ${w.id} "${w.title}": ${w.timingText}. It runs once the user starts it under Scheduled; carry on.`,
      };
    } catch (e) {
      return { ok: false, output: `NOT SET: nothing was scheduled. ${e instanceof Error ? e.message : String(e)}` };
    }
  },
});
