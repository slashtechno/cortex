// Times and days as the user's clock shows them: in the server's time zone (Settings, General), on a 24-hour clock like its schedule text.
import { parseDateTime, toZoned } from "@internationalized/date";
import { createContext, useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { DAY_MS } from "@cortex/shared";
import { api } from "./api.ts";

export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The server's time zone: the one chosen in Settings, else its own. */
export const useZoneState = () => useQuery({ queryKey: ["timezone"], queryFn: api.timeZone, staleTime: Infinity });

/** The zone every time in the app is shown in; the Shell provides the server's, and this browser's stands in until it loads. */
export const ZoneContext = createContext<string | null>(null);
export const useZone = () => useContext(ZoneContext) ?? browserZone();

const formats = new Map<string, Intl.DateTimeFormat>();
/** The parts of a moment in a zone, by type; formatters are cached per zone and options. */
function parts(at: number, zone: string, o: Intl.DateTimeFormatOptions): Record<string, string> {
  const key = `${zone}|${JSON.stringify(o)}`;
  let f = formats.get(key);
  if (!f) formats.set(key, (f = new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...o })));
  return Object.fromEntries(f.formatToParts(at).map((p) => [p.type, p.value]));
}

/** The calendar day a moment falls on in a zone, as a count of days, so two moments' days can be compared and subtracted. */
function dayNumber(at: number, zone: string): number {
  const p = parts(at, zone, { year: "numeric", month: "numeric", day: "numeric" });
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) / DAY_MS;
}

/** "14:02". */
export function hm(at: number, zone: string): string {
  const p = parts(at, zone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return `${p.hour}:${p.minute}`;
}

/** "Mon 7 Dec", with the year when it is not this year's. */
function day(at: number, zone: string, now: number): string {
  const p = parts(at, zone, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const year = parts(now, zone, { year: "numeric" }).year;
  return `${p.weekday} ${p.day} ${p.month}${p.year === year ? "" : ` ${p.year}`}`;
}

/** "Today", "Yesterday", "Mon 7 Dec": a day divider's label. */
export function dayLabel(at: number, zone: string, now = Date.now()): string {
  const ago = dayNumber(now, zone) - dayNumber(at, zone);
  return ago === 0 ? "Today" : ago === 1 ? "Yesterday" : day(at, zone, now);
}

/** The day line a list shows above a moment: where its day differs from the moment before it (`last`), and above the first unless that is today. */
export const dayBreak = (at: number, last: number | undefined, zone: string, now = Date.now()): string | null =>
  dayNumber(at, zone) === dayNumber(last ?? now, zone) ? null : dayLabel(at, zone, now);

/** "14:02" today, "Mon 7 Dec, 14:02" on another day. */
export function clock(at: number, zone: string, now = Date.now()): string {
  return dayNumber(at, zone) === dayNumber(now, zone) ? hm(at, zone) : `${day(at, zone, now)}, ${hm(at, zone)}`;
}

/** "7 Dec 2026": a date with its year, for records such as a passkey's. */
export function date(at: number, zone: string): string {
  const p = parts(at, zone, { day: "numeric", month: "short", year: "numeric" });
  return `${p.day} ${p.month} ${p.year}`;
}

/** "7 Dec 2026, 14:02". */
export const dateTime = (at: number, zone: string) => `${date(at, zone)}, ${hm(at, zone)}`;

/** A datetime-local value ("2026-12-07T14:02") for a moment in a zone. */
export function wallTime(at: number, zone: string): string {
  const p = parts(at, zone, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** The moment a datetime-local value names in a zone; NaN when it is not one. A time in a DST gap moves forward. */
export function fromWallTime(value: string, zone: string): number {
  // A date alone also parses, as midnight; a datetime-local value always has its time.
  if (!value.includes("T")) return Number.NaN;
  try {
    return toZoned(parseDateTime(value), zone).toDate().getTime();
  } catch {
    return Number.NaN;
  }
}
