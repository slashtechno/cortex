import { z } from "zod";
import { getOptionalSecret } from "../../../app/src/skills/getSecret.ts";

export const REQUIRES = { optionalSecrets: ["CALENDAR_ICS_URL"] };

// ---------------------------------------------------------------------------
// ICS parsing with recurring (RRULE) event expansion
// ---------------------------------------------------------------------------

const DAY_INDEX: Record<string, number> = {
  SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6,
};

interface RawEvent {
  summary?: string;
  location?: string;
  dtstart?: string;
  dtend?: string;
  allDay: boolean;
  rrule?: string;
  exdates: string[];
  tz?: string;
}

function parseIcsDate(value: string, tz?: string): Date | null {
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return null;
  const [, y, mo, d, h = "0", mi = "0", s = "0", z] = m;
  if (z) return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s));
  // Floating/local time. The feed's events are in America/Chicago; treat
  // floating times as that zone so recurring events land on the right day.
  const offset = tz === "America/Chicago" ? -6 : 0;
  return new Date(Date.UTC(+y, +mo - 1, +d, +h - offset, +mi, +s));
}

function parseRrule(rrule: string) {
  const get = (k: string) => {
    const m = rrule.match(new RegExp(`${k}=([^;]+)`));
    return m ? m[1] : undefined;
  };
  return {
    freq: get("FREQ"),
    interval: parseInt(get("INTERVAL") || "1", 10),
    byday: get("BYDAY")?.split(","),
    until: get("UNTIL"),
    count: get("COUNT") ? parseInt(get("COUNT")!, 10) : undefined,
  };
}

function parseUntil(until: string | undefined): Date | null {
  if (!until) return null;
  const m = until.match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 23, 59, 59));
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getUTCFullYear() === b.getUTCFullYear() &&
    a.getUTCMonth() === b.getUTCMonth() &&
    a.getUTCDate() === b.getUTCDate()
  );
}

/** Expand a recurring event into concrete occurrences within [start, end]. */
function expandOccurrences(
  ev: RawEvent,
  windowStart: Date,
  windowEnd: Date
): Date[] {
  const start = parseIcsDate(ev.dtstart!, ev.tz);
  if (!start) return [];
  const r = parseRrule(ev.rrule!);
  const until = parseUntil(r.until);
  const out: Date[] = [];
  const exdates = ev.exdates.map((d) => parseIcsDate(d, ev.tz)).filter(Boolean) as Date[];

  const isExcluded = (d: Date) => exdates.some((x) => sameDay(x, d));

  if (r.freq === "WEEKLY") {
    const interval = r.interval || 1;
    let count = 0;
    // Iterate week by week from the start date.
    for (let d = new Date(start); d <= (until || new Date(8640000000000000)); d.setUTCDate(d.getUTCDate() + 7 * interval)) {
      if (r.byday && r.byday.length) {
        for (const bd of r.byday) {
          const target = new Date(d);
          target.setUTCDate(d.getUTCDate() + ((DAY_INDEX[bd] - d.getUTCDay() + 7) % 7));
          if (target < start) continue;
          if (r.count && count >= r.count) break;
          if (target >= windowStart && target <= windowEnd && !isExcluded(target)) {
            out.push(new Date(target));
          }
          count++;
        }
      } else {
        if (r.count && count >= r.count) break;
        if (d >= windowStart && d <= windowEnd && !isExcluded(d)) out.push(new Date(d));
        count++;
      }
      if (r.count && count >= r.count) break;
    }
  } else if (r.freq === "DAILY") {
    const interval = r.interval || 1;
    let count = 0;
    for (let d = new Date(start); d <= (until || new Date(8640000000000000)); d.setUTCDate(d.getUTCDate() + interval)) {
      if (r.count && count >= r.count) break;
      if (d >= windowStart && d <= windowEnd && !isExcluded(d)) out.push(new Date(d));
      count++;
    }
  } else if (r.freq === "YEARLY") {
    // Birthdays / annual events: repeat on the same month/day each year.
    for (let y = windowStart.getUTCFullYear(); y <= windowEnd.getUTCFullYear(); y++) {
      const d = new Date(Date.UTC(y, start.getUTCMonth(), start.getUTCDate()));
      if (d >= windowStart && d <= windowEnd && !isExcluded(d)) out.push(d);
    }
  }
  return out;
}

function parseIcs(
  ics: string,
  daysAhead: number
): Array<{ summary: string; start: Date | null; allDay: boolean; location?: string }> {
  const lines = ics.split(/\r?\n/);
  const events: RawEvent[] = [];
  let inEvent = false;
  let cur: RawEvent | null = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (line === "BEGIN:VEVENT") {
      inEvent = true;
      cur = { allDay: false, exdates: [] };
      continue;
    }
    if (line === "END:VEVENT") {
      inEvent = false;
      if (cur && (cur.summary || cur.dtstart)) events.push(cur);
      cur = null;
      continue;
    }
    if (!inEvent || !cur) continue;

    if (line.startsWith("SUMMARY:")) cur.summary = line.slice(8);
    else if (line.startsWith("LOCATION:")) cur.location = line.slice(9);
    else if (line.startsWith("DTSTART")) {
      const val = line.split(":")[1];
      cur.allDay = /VALUE=DATE/.test(line) || /^\d{8}$/.test(val);
      cur.dtstart = val;
      const tzm = line.match(/TZID=([^:;]+)/);
      if (tzm) cur.tz = tzm[1];
    } else if (line.startsWith("DTEND")) {
      cur.dtend = line.split(":")[1];
    } else if (line.startsWith("RRULE:")) {
      cur.rrule = line.slice(6);
    } else if (line.startsWith("EXDATE")) {
      const val = line.split(":")[1];
      if (val) cur.exdates.push(val);
    }
  }

  const now = new Date();
  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const horizon = new Date(startOfToday.getTime() + daysAhead * 86400000);

  const result: Array<{ summary: string; start: Date | null; allDay: boolean; location?: string }> = [];

  for (const ev of events) {
    if (ev.rrule) {
      const occs = expandOccurrences(ev, startOfToday, horizon);
      for (const o of occs) {
        result.push({
          summary: ev.summary || "(untitled)",
          start: o,
          allDay: ev.allDay,
          location: ev.location,
        });
      }
    } else {
      const s = parseIcsDate(ev.dtstart!, ev.tz);
      if (s && s >= startOfToday && s <= horizon) {
        result.push({
          summary: ev.summary || "(untitled)",
          start: s,
          allDay: ev.allDay,
          location: ev.location,
        });
      }
    }
  }

  return result.sort((a, b) => (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0));
}

export const TOOLS = [
  {
    name: "calendar_events",
    description:
      "Fetch upcoming events from an ICS calendar feed (e.g. Google Calendar's 'Secret address in iCal format'). Returns events from today through the next N days, sorted by start time, each with summary, start date, all-day flag, and optional location. Recurring events (RRULE) are expanded into their individual occurrences. Args: icsUrl (string, optional): URL to the calendar's ICS feed; if omitted, uses the CALENDAR_ICS_URL optional secret; if neither is set, returns null. daysAhead (number, optional, default 3): how many days of upcoming events to include.",
    inputSchema: z.object({
      icsUrl: z.string().optional().describe("URL to the calendar's ICS feed. If omitted, uses the CALENDAR_ICS_URL optional secret; if neither is set, returns null."),
      daysAhead: z.number().optional().describe("How many days of upcoming events to include. Default 3."),
    }),
    trust: "sandboxed",
    execute: async ({ icsUrl, daysAhead }: { icsUrl?: string; daysAhead?: number }) => {
      const url = icsUrl ?? (await getOptionalSecret("CALENDAR_ICS_URL"));
      if (!url || !/^https?:\/\//i.test(url)) {
        return null;
      }
      const ics = await fetch(url).then((r) => r.text());
      return parseIcs(ics, daysAhead ?? 3);
    },
  },
];
