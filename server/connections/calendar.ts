// A calendar, read from its private .ics link. Links like this cannot be written to.
import ical, { type EventInstance, type ParameterValue } from "node-ical";
import { z } from "zod";
import { clock, moment, zoneOf } from "../time.ts";
import { type Tool, tool } from "../tools/tool.ts";
import type { CalendarData } from "./store.ts";

const day = 86_400_000;

export const calendarTools = ({ secret }: CalendarData): Tool[] => [
  tool({
    name: "events",
    description: "Lists the events between two times, soonest first. Without times: the next 7 days.",
    input: z.object({
      from: z.string().optional().describe("Such as 2027-01-31 or 2027-01-31T09:00, in the user's own time."),
      to: z.string().optional().describe("The end, which is not included."),
      text: z.string().optional().describe("Only events with these words."),
    }),
    async run({ from, to, text }, { user_id }) {
      const zone = zoneOf(user_id);
      const start = from ? moment(from, zone) : Date.now();
      const end = to ? moment(to, zone) : start + 7 * day;
      if (end <= start) throw new Error("to must be later than from");
      const events = listEvents(await loadCalendar(secret), start, end, zone, text);
      return events.join("\n") || "No events.";
    },
  }),
];

/** Fetches the calendar. The link is a secret, so no error repeats it. */
export async function loadCalendar(link: string): Promise<string> {
  const response = await fetch(link.replace(/^webcal:/i, "https:"), {
    signal: AbortSignal.timeout(60_000),
  }).catch(() => {
    throw new Error("The calendar's server cannot be reached, or took more than a minute");
  });
  if (!response.ok) throw new Error(`The calendar's server answered ${response.status}`);
  const text = await response.text();
  if (!text.includes("BEGIN:VCALENDAR"))
    throw new Error("That link is not a calendar. It usually ends in .ics.");
  return text;
}

export function listEvents(calendar: string, start: number, end: number, zone: string, text = ""): string[] {
  // A day more on both sides: whole days are worked out in the server's time zone, and picked in the user's below.
  const around = { from: new Date(start - day), to: new Date(end + day), expandOngoing: true };
  return Object.values(ical.sync.parseICS(calendar))
    .flatMap((entry) => (entry?.type === "VEVENT" ? ical.expandRecurringEvent(entry, around) : []))
    .map((event) => ({
      event,
      starts: timeOf(event.start, event, zone),
      ends: timeOf(event.end, event, zone),
    }))
    .filter(({ starts, ends }) => starts < end && Math.max(ends, starts + 1) > start)
    .sort((a, b) => a.starts - b.starts)
    .map(({ event, starts, ends }) => describe(event, starts, ends, zone))
    .filter((line) => line.toLowerCase().includes(text.toLowerCase()));
}

/** A whole day is a date, and begins when that date does for the user. */
function timeOf(date: Date, { isFullDay }: EventInstance, zone: string) {
  if (!isFullDay) return date.getTime();
  const plain = new Temporal.PlainDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
  return plain.toZonedDateTime(zone).epochMilliseconds;
}

function describe({ event, summary, isFullDay }: EventInstance, starts: number, ends: number, zone: string) {
  const date = (time: number) => clock(time, zone).slice(0, 10);
  const last = date(ends - 1); // a calendar gives the day after
  const when = isFullDay
    ? [...new Set([date(starts), last])].join(" to ")
    : `${clock(starts, zone)} to ${clock(ends, zone)}`;
  const title = `${plain(summary) || "(no title)"}${event.status === "CANCELLED" ? " (cancelled)" : ""}`;
  const notes = plain(event.description).trim().replaceAll("\n", "\n  ");
  return [when, title, plain(event.location)].filter(Boolean).join(" | ") + (notes && `\n  ${notes}`);
}

const plain = (value?: ParameterValue) => (typeof value === "object" ? value.val : (value ?? ""));
