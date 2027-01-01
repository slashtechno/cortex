// Times as the user's clock shows them. A box is on UTC by itself.
import { getSetting } from "./db.ts";
import { zoneNamed } from "./zones.ts";

/** The time zone in the user's profile. */
export function zoneOf(userId: string): string {
  const saved = getSetting<string>(userId, "timeZone") ?? "UTC";
  return zoneNamed(saved)?.name ?? saved;
}

/** "2027-01-31 09:00" */
export const clock = (time: number | Date, timeZone: string) =>
  new Date(time).toLocaleString("sv-SE", { timeZone, dateStyle: "short", timeStyle: "short" });

/** The moment a date or time such as 2027-01-31 or 2027-01-31T09:00 means for the user. */
export function moment(text: string, timeZone: string): number {
  try {
    return Temporal.PlainDateTime.from(text.trim()).toZonedDateTime(timeZone).epochMilliseconds;
  } catch {
    throw new Error(`"${text}" is not a date such as 2027-01-31`);
  }
}
