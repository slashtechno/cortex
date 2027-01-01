// Times as the user's clock shows them. A box is on UTC by itself.
import { getTimezone } from "countries-and-timezones";
import { getSetting } from "./db.ts";

/** The time zone in the user's profile. */
export const zoneOf = (userId: string) => getSetting<string>(userId, "timeZone") ?? "UTC";

/** The same for a box. Browsers still say Asia/Calcutta, and a box that only knows Asia/Kolkata would show UTC. */
export const boxZoneOf = (userId: string) => getTimezone(zoneOf(userId))?.aliasOf ?? zoneOf(userId);

export const isZone = (name: string) => {
  try {
    return Boolean(new Intl.DateTimeFormat("en", { timeZone: name }));
  } catch {
    return false;
  }
};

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
