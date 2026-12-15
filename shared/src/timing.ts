// A schedule's timing in words, for its row and for the call that sets it.
import type { Timing } from "./api.ts";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const two = (n: string) => n.padStart(2, "0");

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
  const [min, hour, dom, mon, dow] = s.expr.trim().split(/\s+/) as [string, string, string, string, string];
  const plain = (x: string) => /^\d+$/.test(x);
  if (plain(min) && hour === "*" && dom === "*" && mon === "*" && dow === "*") return `Every hour at :${two(min)}`;
  if (plain(min) && plain(hour) && dom === "*" && mon === "*") {
    const time = `${two(hour)}:${two(min)}`;
    if (dow === "*") return `Every day at ${time}`;
    if (dow === "1-5") return `Weekdays at ${time}`;
    if (plain(dow) && Number(dow) < 7) return `Every ${DAYS[Number(dow)]} at ${time}`;
  }
  return `Cron ${s.expr.trim()}`;
}

type ScheduleArgs = { report_to?: unknown; in_minutes?: unknown; at?: unknown; every_minutes?: unknown; cron?: unknown; source?: unknown };
/** Whether a schedule call runs once: a start time and no repeat, which wins when both are given. */
export const runsOnce = (a: ScheduleArgs) => (a.in_minutes != null || a.at != null) && a.every_minutes == null && a.cron == null;
/** Whether a schedule call's runs continue the task that set it, which posts nothing to Home: report_to when given, else a one-off with no source. */
export const reportsHere = (a: ScheduleArgs) => (a.report_to ? a.report_to === "this_task" : runsOnce(a) && !a.source);
