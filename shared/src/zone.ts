// A zone's offset at a moment, and a moment on its wall clock: as the times a model reads and the web's zone picker write them.

/** "UTC+01:00", "UTC-05:00", "UTC+00:00". */
export function zoneOffset(timeZone: string, at: number): string {
  const name = new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "longOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  return name === "GMT" ? "UTC+00:00" : name.replace("GMT", "UTC");
}

/** "2026-12-16 04:00": a moment as a wall clock in the zone shows it. */
export function wallClock(timeZone: string, at: number): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
