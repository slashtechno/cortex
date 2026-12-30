// A schedule's timing in words, for its row and for the call that sets it.
import { CronExpressionParser } from "cron-parser";
import cronstrue from "cronstrue";
import type { ScheduleInput, Timing } from "./api.ts";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const two = (n: number) => String(n).padStart(2, "0");

/** The common shapes a cron expression may have, which the schedule form edits and its row names in words; null for any other. */
export type CronShape = { kind: "hourly"; minute: number } | { kind: "daily" | "weekdays"; hour: number; minute: number } | { kind: "weekly"; day: number; hour: number; minute: number };

export function cronShape(expr: string): CronShape | null {
  let f: ReturnType<typeof CronExpressionParser.parse>["fields"];
  try {
    f = CronExpressionParser.parse(expr).fields;
  } catch {
    return null;
  }
  const [minute, ...more] = f.minute.values;
  if (minute === undefined || more.length || !f.dayOfMonth.isWildcard || !f.month.isWildcard || f.second.values.join() !== "0") return null;
  if (f.hour.isWildcard) return f.dayOfWeek.isWildcard ? { kind: "hourly", minute } : null;
  if (f.hour.values.length !== 1) return null;
  const hour = f.hour.values[0]!;
  // A day may be "L", the last of its kind in the month, which no common shape has.
  const days = f.dayOfWeek.values.map(Number);
  if (f.dayOfWeek.isWildcard) return { kind: "daily", hour, minute };
  if (days.join() === "1,2,3,4,5") return { kind: "weekdays", hour, minute };
  return days.length === 1 && Number.isInteger(days[0]) ? { kind: "weekly", day: days[0]! % 7, hour, minute } : null;
}

/** A cron expression in words, by its shape or else by cronstrue; one cron cannot read still shows itself. */
function cronWords(expr: string): string {
  const s = cronShape(expr);
  if (s?.kind === "hourly") return `Every hour at :${two(s.minute)}`;
  if (s) {
    const time = `${two(s.hour)}:${two(s.minute)}`;
    if (s.kind === "weekly") return `Every ${DAYS[s.day]} at ${time}`;
    return s.kind === "daily" ? `Every day at ${time}` : `Weekdays at ${time}`;
  }
  try {
    return cronstrue.toString(expr, { use24HourTimeFormat: true, throwExceptionOnParseError: true });
  } catch {
    return `Cron ${expr}`;
  }
}

/** Words for common schedules; anything else shows the cron expression itself. */
export function describeTiming(s: Timing, timeZone: string): string {
  if (s.kind === "every") {
    const m = s.minutes;
    if (m % 1440 === 0) return m === 1440 ? "Every day" : `Every ${m / 1440} days`;
    if (m % 60 === 0) return m === 60 ? "Every hour" : `Every ${m / 60} hours`;
    return `Every ${m} minutes`;
  }
  if (s.kind === "once")
    return `Once, ${new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(s.at)}`;
  return cronWords(s.expr.trim());
}

type ScheduleArgs = { in_minutes?: unknown; at?: unknown; every_minutes?: unknown; cron?: unknown; source?: unknown; new_task?: unknown };
/** Whether a schedule call runs once: a start time and no repeat, which wins when both are given. */
const runsOnce = (a: ScheduleArgs) => (a.in_minutes != null || a.at != null) && a.every_minutes == null && a.cron == null;
/** A one-off with no source that continues a task: the only schedule a task starts without the user. */
export const isFollowUp = (w: Pick<ScheduleInput, "timing" | "source" | "targetTaskId">) => w.timing.kind === "once" && !w.source && !!w.targetTaskId;

/** Whether a schedule call sets a follow-up, from its arguments, as it streams. */
export const startsAtOnce = (a: ScheduleArgs) => runsOnce(a) && !a.source && !a.new_task;
