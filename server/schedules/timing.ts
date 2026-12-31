// When a schedule is due. The web app uses this too, so both read a timing the same way.
import { Cron } from "croner";
import cronstrue from "cronstrue";

const once = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/;
export const isOnce = (timing: string) => once.test(timing);

/** The next time, or null if there is none. Fails with words for the user if the timing makes no sense. */
export function nextTime(timing: string, timeZone: string, after = new Date()): number | null {
  let cron: Cron;
  try {
    // Five parts only: a sixth would be seconds, and a mistake there runs an agent all day.
    if (!isOnce(timing) && timing.trim().split(/\s+/).length !== 5) throw new Error();
    cron = new Cron(timing, { timezone: timeZone, paused: true });
    return cron.nextRun(after)?.getTime() ?? null;
  } catch {
    throw new Error(`"${timing}" is not a time or a cron line with five parts`);
  }
}

/** "At 09:00 AM, only on Monday" */
export function describeTiming(timing: string): string {
  if (isOnce(timing))
    return new Date(timing).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  try {
    return cronstrue.toString(timing, { verbose: true, use24HourTimeFormat: uses24Hours });
  } catch {
    return timing;
  }
}

const uses24Hours = !new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12;
