// Times as the user's clock shows them. A box has the time zone of its server, which says nothing about them.
import { getSetting } from "./db.ts";

/** Where the user last opened Cortex. */
export const zoneOf = (userId: string) => getSetting<string>(userId, "timeZone") ?? "UTC";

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
