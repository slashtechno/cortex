// Wake schedules: validation, the next run after a moment, and a short description. Cron uses the saved time zone.
import { CronExpressionParser } from "cron-parser";
import type { WakeSchedule } from "@cortex/shared";

export class BadSchedule extends Error {}

const MIN_EVERY = 5;
const MAX_EVERY = 525_600;

export function checkSchedule(s: WakeSchedule, timeZone: string): void {
  if (s.kind === "every" && (!Number.isInteger(s.minutes) || s.minutes < MIN_EVERY || s.minutes > MAX_EVERY)) throw new BadSchedule(`Repeat every ${MIN_EVERY} minutes or more, in whole minutes.`);
  if (s.kind === "once" && !Number.isFinite(s.at)) throw new BadSchedule("Choose when it runs.");
  if (s.kind === "cron") {
    if (s.expr.trim().split(/\s+/).length !== 5) throw new BadSchedule("A cron schedule has five fields: minute, hour, day of month, month and day of week.");
    try {
      CronExpressionParser.parse(s.expr, { tz: timeZone }).next();
    } catch (e) {
      throw new BadSchedule(`That cron schedule does not parse: ${e instanceof Error ? e.message : e}.`);
    }
  }
}

/** The first run after `after`; null when a one-off has already run. Late runs never queue up: the next one counts from `after`. */
export function nextAt(s: WakeSchedule, after: number, timeZone: string, last?: number | null): number | null {
  if (s.kind === "once") return last ? null : s.at;
  if (s.kind === "every") return after + s.minutes * 60_000;
  return CronExpressionParser.parse(s.expr, { currentDate: new Date(after), tz: timeZone })
    .next()
    .getTime();
}

/** The next `n` run times, for the form's preview. */
export function upcoming(s: WakeSchedule, from: number, timeZone: string, n = 3): number[] {
  if (s.kind === "once") return [s.at];
  const out: number[] = [];
  let at = from;
  for (let i = 0; i < n; i++) {
    at = nextAt(s, at, timeZone)!;
    out.push(at);
  }
  return out;
}

/** "Sunday 6 December 2026, 12:29 (Europe/Berlin, UTC+01:00)": a moment as the user's clock shows it, with the offset an ISO time needs. */
export function localTime(at: number, timeZone: string): string {
  const parts = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone, ...o }).formatToParts(at);
  const day = parts({ weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .map((p) => p.value)
    .join("")
    .replace(" at ", ", ");
  const offset = parts({ timeZoneName: "longOffset" }).find((p) => p.type === "timeZoneName")?.value.replace("GMT", "UTC") ?? "UTC";
  return `${day} (${timeZone}, ${offset === "UTC" ? "UTC+00:00" : offset})`;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const two = (n: string) => n.padStart(2, "0");

/** Words for common schedules; anything else shows the cron expression itself. */
export function describe(s: WakeSchedule, timeZone: string): string {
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
