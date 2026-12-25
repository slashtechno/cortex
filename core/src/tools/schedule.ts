// Sets, lists, changes, pauses, runs and deletes schedules: visible rows under Scheduled. A one-off follow-up in this task starts at once; the rest waits for the user to start it.
import { parseAbsolute } from "@internationalized/date";
import { z } from "zod";
import { MAX_EVERY, MAX_FILTER, MAX_INSTRUCTION, MAX_TITLE, continuesHere, scheduleState, type ScheduleInput, type Timing } from "@cortex/shared";
import type { Task } from "../store/index.ts";
import { defineTool, type ToolServices } from "./spec.ts";

const Schema = z.object({
  title: z.string().min(1).max(MAX_TITLE).describe("Short name, shown under Scheduled"),
  instruction: z.string().max(MAX_INSTRUCTION).describe("What to do when it runs, read without this conversation; empty to only list what source found"),
  in_minutes: z.number().int().min(1).max(525_600).optional().describe("Run once, this many minutes from now"),
  at: z.string().optional().describe("Run once at this ISO 8601 time with UTC offset"),
  every_minutes: z.number().int().min(1).max(MAX_EVERY).optional().describe("Repeat this often"),
  cron: z.string().max(100).optional().describe("Repeat on this cron schedule, in the user's time zone"),
  source: z
    .object({ tool: z.string().min(1), args: z.record(z.string(), z.unknown()) })
    .optional()
    .describe("A read call to make each time, such as web_fetch with a url; it runs only when that finds something new"),
  filter: z.string().max(MAX_FILTER).optional().describe("With source: which new items count, in plain words"),
});

const TIMES = ["in_minutes", "at", "every_minutes", "cron"] as const;

/** An ISO time with Z or an offset; NaN without one, which would be read on the server's clock, not the user's. */
const instant = (s: string) => {
  try {
    return parseAbsolute(s.trim().replace(" ", "T"), "UTC").toDate().getTime();
  } catch {
    return Number.NaN;
  }
};

/** `clock`: the time now on the user's clock, quoted back when a time cannot be read. */
function timingOf(a: Pick<z.infer<typeof Schema>, (typeof TIMES)[number]>, now: number, clock: () => string): Timing | string {
  const repeats = [a.every_minutes, a.cron].filter((x) => x !== undefined).length;
  const starts = [a.in_minutes, a.at].filter((x) => x !== undefined).length;
  // A repeat with a start time as well is read as the repeat, as the gate reads it: models often pair a cron with its first run.
  if (repeats > 1 || (!repeats && starts !== 1)) return "Give exactly one of in_minutes, at, every_minutes or cron.";
  if (repeats) return a.every_minutes !== undefined ? { kind: "every", minutes: a.every_minutes } : { kind: "cron", expr: a.cron! };
  if (a.in_minutes !== undefined) return { kind: "once", at: now + a.in_minutes * 60_000 };
  const at = instant(a.at!);
  if (!Number.isFinite(at)) return `at must be an ISO 8601 time with its UTC offset, such as 2026-12-08T09:00:00+01:00. It is now ${clock()}.`;
  return { kind: "once", at };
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

export const schedule = defineTool({
  name: "schedule",
  description:
    "Schedule later work. A one-off without a source continues this task; anything else runs in a new task each time. Runs are unattended: reads run, but commands and writes may wait for the user.",
  schema: Schema,
  // A scheduled run creating more schedules compounds; only chat tasks may.
  kinds: ["chat"],
  // A follow-up only wakes this task, whose gate still weighs everything the woken run does; the rest are suggestions.
  gate: () => ({ kind: "suggest" }),
  check(a, ctx) {
    const i = inputOf(a, ctx.task, ctx.services.schedules.clock);
    return typeof i === "string" ? i : ctx.services.schedules.check(i);
  },
  async run(a, ctx) {
    const i = inputOf(a, ctx.task, ctx.services.schedules.clock);
    if (typeof i === "string") throw new Error(i);
    const w = ctx.services.schedules.create(i, { createdBy: "agent", originTaskId: ctx.task.id });
    return {
      ok: true,
      output: w.enabled
        ? `Set ${w.id} "${w.title}": ${w.timingText}${w.nextAt ? `, next at ${new Date(w.nextAt).toISOString()}` : ""}.`
        : `Suggested ${w.id} "${w.title}": ${w.timingText}. It runs once the user starts it under Scheduled; carry on.`,
    };
  },
});

const Edit = Schema.partial().extend({
  action: z.enum(["list", "change", "pause", "resume", "run", "delete"]).describe("run fires it once now, whatever its time"),
  id: z.string().optional().describe("The schedule's id from list, such as w_..."),
  title: z.string().optional().describe("Its current title, shown to the user"),
  new_title: z.string().min(1).max(MAX_TITLE).optional(),
});

/** What the call acts on, with the fields it changes, or why it cannot be done. The title must be the schedule's own, since the approval names it by that. */
function changeOf(a: z.infer<typeof Edit>, schedules: ToolServices["schedules"]): { id: string; patch: Partial<ScheduleInput> } | string {
  const w = a.id ? schedules.get(a.id) : null;
  if (!w) return 'No such schedule. Use action "list" to see their ids.';
  if (a.title !== w.title) return `${w.id} is titled "${w.title}". Give that as title if it is the one you mean.`;
  const starts = a.action === "resume" || a.action === "run";
  if (starts && scheduleState(w) === "suggested") return "It is a suggestion: the user starts it, under Scheduled.";
  if (a.action === "resume") return schedules.missed(w) ?? { id: w.id, patch: {} };
  if (a.action !== "change") return { id: w.id, patch: {} };
  const timing = TIMES.some((k) => a[k] !== undefined) ? timingOf(a, Date.now(), schedules.clock) : undefined;
  if (typeof timing === "string") return timing;
  const patch = {
    ...(a.new_title !== undefined ? { title: a.new_title } : {}),
    ...(a.instruction !== undefined ? { instruction: a.instruction } : {}),
    ...(a.filter !== undefined ? { filter: a.filter } : {}),
    ...(a.source !== undefined ? { source: a.source } : {}),
    ...(timing ? { timing } : {}),
  };
  if (!Object.keys(patch).length) return "Give at least one field to change.";
  return schedules.check(patch, w.id) ?? { id: w.id, patch };
}

const VERB = { change: "Change", pause: "Pause", resume: "Resume", run: "Run", delete: "Delete" };

export const scheduleEdit = defineTool({
  name: "schedule_edit",
  description: "List every schedule with its last result, or change, pause, resume, run or delete one by id. A change keeps what is left out.",
  schema: Edit,
  kinds: ["chat"],
  // As when it was set: this task's own follow-up or suggestion needs no approval. Another task's would still carry that task's name.
  gate(a, at) {
    if (a.action === "list") return null;
    const w = a.id ? at.schedule?.(a.id) : null;
    const own = w?.createdBy === "agent" && w.originTaskId === at.task.id && (w.targetTaskId === at.task.id || scheduleState(w) === "suggested");
    if (own) return { kind: "suggest" };
    const { action, ...change } = a;
    // Anything but a change is judged by what the schedule does, never by what the call says of it.
    const args = action === "change" || !w ? change : { title: w.title, when: w.timingText, instruction: w.instruction, filter: w.filter, source: w.source };
    return { kind: "kept", summary: `${VERB[action]} a schedule the user has`, args };
  },
  check(a, ctx) {
    const c = a.action === "list" ? null : changeOf(a, ctx.services.schedules);
    return typeof c === "string" ? c : null;
  },
  async run(a, ctx) {
    const { schedules } = ctx.services;
    if (a.action === "list") {
      const line = (w: ReturnType<typeof schedules.list>[number]) =>
        JSON.stringify({
          id: w.id,
          title: w.title,
          state: scheduleState(w),
          when: w.timingText,
          ...(w.nextAt ? { next: schedules.clock(w.nextAt) } : {}),
          ...(w.lastAt ? { last: [w.lastStatus, schedules.clock(w.lastAt), w.lastResult].filter(Boolean).join(", ") } : {}),
          instruction: w.instruction,
          ...(w.filter ? { filter: w.filter } : {}),
          ...(w.source ? { source: w.source } : {}),
        });
      return { ok: true, output: schedules.list().map(line).join("\n") || "There are no schedules." };
    }
    const c = changeOf(a, schedules);
    if (typeof c === "string") return { ok: false, output: c };
    if (a.action === "delete") {
      schedules.remove(c.id);
      return { ok: true, output: `Deleted "${a.title}".` };
    }
    if (a.action === "run") {
      try {
        await schedules.runNow(c.id);
      } catch (e) {
        return { ok: false, output: `"${a.title}" did not run: ${e instanceof Error ? e.message : e}` };
      }
      const w = schedules.get(c.id);
      if (!w) return { ok: false, output: `"${a.title}" was deleted while it ran.` };
      return { ok: w.lastStatus !== "failed", output: `Ran "${w.title}": ${w.lastResult ?? w.lastStatus}${w.lastTaskId ? `, in /t/${w.lastTaskId}` : ""}.` };
    }
    if (a.action !== "change") return { ok: true, output: `"${a.title}" is ${scheduleState(schedules.setEnabled(c.id, a.action === "resume"))}.` };
    // One the user has not started, or paused, stays so.
    const w = schedules.update(c.id, c.patch, ["active", "done"].includes(scheduleState(schedules.get(c.id)!)));
    return { ok: true, output: `Changed "${w.title}": ${w.timingText}, ${scheduleState(w)}.` };
  },
});
