// The schedule choices of the Scheduled form, to and from the stored schedule (once, every N minutes, or cron).
import type { WakeSchedule } from "@cortex/shared";

export type When = "once" | "15" | "30" | "60" | "daily" | "weekdays" | "weekly" | "minutes" | "cron";

/** What the form holds: the choice and the fields some choices need. */
export type WhenState = { when: When; at: string; time: string; weekday: string; minutes: string; cron: string };

export const WHEN_OPTIONS: { value: When; label: string }[] = [
  { value: "once", label: "Once" },
  { value: "15", label: "Every 15 minutes" },
  { value: "30", label: "Every 30 minutes" },
  { value: "60", label: "Every hour" },
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Every week" },
  { value: "minutes", label: "Every N minutes" },
  { value: "cron", label: "Cron" },
];

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const two = (n: number | string) => String(n).padStart(2, "0");

/** A datetime-local value for a time, in the browser's zone. */
export const localValue = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** An hour from now, rounded to the minute. */
export function inAnHour(now = Date.now()): string {
  const d = new Date(now + 3_600_000);
  d.setSeconds(0, 0);
  return localValue(d.getTime());
}

export function initialWhen(s: WakeSchedule | undefined, fallback: When, now = Date.now()): WhenState {
  const base: WhenState = { when: fallback, at: inAnHour(now), time: "08:00", weekday: "1", minutes: "45", cron: "0 8 * * *" };
  if (!s) return base;
  if (s.kind === "once") return { ...base, when: "once", at: localValue(s.at) };
  if (s.kind === "every") return s.minutes === 15 || s.minutes === 30 || s.minutes === 60 ? { ...base, when: String(s.minutes) as When } : { ...base, when: "minutes", minutes: String(s.minutes) };
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-6])$/.exec(s.expr.trim());
  if (!m) return { ...base, when: "cron", cron: s.expr };
  const time = `${two(m[2]!)}:${two(m[1]!)}`;
  if (m[3] === "*") return { ...base, when: "daily", time, cron: s.expr };
  if (m[3] === "1-5") return { ...base, when: "weekdays", time, cron: s.expr };
  return { ...base, when: "weekly", time, weekday: m[3]!, cron: s.expr };
}

/** The schedule to store, or null while a needed field is empty or invalid. */
export function toSchedule(s: WhenState): WakeSchedule | null {
  switch (s.when) {
    case "once": {
      const at = new Date(s.at).getTime();
      return Number.isFinite(at) ? { kind: "once", at } : null;
    }
    case "15":
    case "30":
    case "60":
      return { kind: "every", minutes: Number(s.when) };
    case "minutes": {
      const n = Math.round(Number(s.minutes));
      return n > 0 ? { kind: "every", minutes: n } : null;
    }
    case "cron":
      return s.cron.trim() ? { kind: "cron", expr: s.cron.trim() } : null;
    default: {
      const m = /^(\d{2}):(\d{2})$/.exec(s.time);
      if (!m) return null;
      const days = s.when === "daily" ? "*" : s.when === "weekdays" ? "1-5" : s.weekday;
      return { kind: "cron", expr: `${Number(m[2])} ${Number(m[1])} * * ${days}` };
    }
  }
}
