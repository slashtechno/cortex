// A zone's offset at a moment, and a moment with no zone: as core's clock line, the web's zone picker and an event's prompt stamp write them.

/** "UTC+01:00", "UTC-05:00", "UTC+00:00". */
export function zoneOffset(timeZone: string, at: number): string {
  const name = new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "longOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  return name === "GMT" ? "UTC+00:00" : name.replace("GMT", "UTC");
}

/** "2026-12-06T18:41:00Z": a moment with no zone, so a rendered stamp never changes when the zone does. */
export const instant = (at: number) => new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z");

const wallParts = (timeZone: string, at: number) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return { y: p.year!, mo: p.month!, d: p.day!, h: p.hour!, mi: p.minute! };
};

/** "2026-12-16 04:00": a moment as a wall clock in the zone shows it. */
export function wallClock(timeZone: string, at: number): string {
  const p = wallParts(timeZone, at);
  return `${p.y}-${p.mo}-${p.d} ${p.h}:${p.mi}`;
}

/** The moment a wall-clock time in a zone names; the offset is checked twice so a daylight-saving change is honoured, and a time in its gap moves forward. */
export function fromWallClock(timeZone: string, y: number, mo: number, d: number, h = 0, mi = 0): number {
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  const offset = (at: number) => {
    const p = wallParts(timeZone, at);
    return Date.UTC(+p.y, +p.mo - 1, +p.d, +p.h, +p.mi) - Math.floor(at / 60_000) * 60_000;
  };
  return naive - offset(naive - offset(naive));
}
