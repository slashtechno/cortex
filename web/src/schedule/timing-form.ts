// The simple choices of the schedule form, and the timing each stands for. What does not fit is "custom".
import { isOnce } from "../../../server/schedules/timing.ts";

export type Timing =
  | { every: "once"; date: string; time: string }
  | { every: "week"; days: string[]; time: string }
  | { every: "custom"; cron: string };

const pad = (number: number | string) => String(number).padStart(2, "0");
export const allDays = ["1", "2", "3", "4", "5", "6", "0"];

export function toTiming(form: Timing): string {
  if (form.every === "custom") return form.cron;
  const [hour, minute] = form.time.split(":").map(Number);
  if (form.every === "once") return `${form.date}T${form.time.slice(0, 5)}`;
  const days = [...form.days].sort().join(",");
  return `${minute} ${hour} * * ${form.days.length === 7 ? "*" : days === "1,2,3,4,5" ? "1-5" : days}`;
}

export function fromTiming(timing: string): Timing {
  if (isOnce(timing)) return { every: "once", date: timing.slice(0, 10), time: timing.slice(11, 16) };
  const [minute = "", hour = "", day = "", month = "", weekday = ""] = timing.split(/\s+/);
  const number = /^\d+$/;
  if (number.test(minute) && number.test(hour) && day === "*" && month === "*") {
    const days = weekday === "*" ? allDays : weekday === "1-5" ? allDays.slice(0, 5) : weekday.split(",");
    if (days.every((day) => /^[0-6]$/.test(day)))
      return { every: "week", days, time: `${pad(hour)}:${pad(minute)}` };
  }
  return { every: "custom", cron: timing };
}
