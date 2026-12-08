// A time zone's offset from UTC at a moment, as core's clock line and the web's zone picker write it.

/** "UTC+01:00", "UTC-05:00", "UTC+00:00". */
export function zoneOffset(timeZone: string, at: number): string {
  const name = new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "longOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  return name === "GMT" ? "UTC+00:00" : name.replace("GMT", "UTC");
}
