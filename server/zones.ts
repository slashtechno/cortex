// The time zones of the world, for the server and the page.
import { getTimeZones } from "@vvo/tzdb";

export const zones = getTimeZones({ includeUtc: true });

/** Also finds a zone by an older name: browsers still say Asia/Calcutta, which a box does not know. */
export const zoneNamed = (name: string) =>
  zones.find((zone) => zone.name === name || zone.group.includes(name));
