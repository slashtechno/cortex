// A zone's offset at a moment, and a moment with no zone: as core's clock line, the web's zone picker and an event's prompt stamp write them.

/** "UTC+01:00", "UTC-05:00", "UTC+00:00". */
export function zoneOffset(timeZone: string, at: number): string {
  const name = new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "longOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  return name === "GMT" ? "UTC+00:00" : name.replace("GMT", "UTC");
}

/** "2026-12-06T18:41:00Z": a moment with no zone, so a rendered stamp never changes when the zone does. */
export const instant = (at: number) => new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z");
