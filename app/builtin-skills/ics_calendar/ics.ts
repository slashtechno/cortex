export const DAY_INDEX: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

const DAY_MS = 86_400_000;

export interface RawEvent {
  uid?: string;
  summary?: string;
  location?: string;
  dtstart?: string;
  dtend?: string;
  allDay: boolean;
  rrule?: string;
  exdates: string[];
  recurrenceId?: string;
  tz?: string;
}

export interface CalendarEvent {
  summary: string;
  start: Date | null;
  end: Date | null;
  allDay: boolean;
  location?: string;
}

// Continuation lines start with one space or tab. Unfold before trimming, or the signal is lost.
export function unfoldLines(ics: string): string[] {
  const out: string[] = [];
  for (const line of ics.split(/\r\n|\r|\n/)) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && out.length > 0) {
      out[out.length - 1] += line.slice(1);
    } else {
      out.push(line);
    }
  }
  return out;
}

// RFC 5545 TEXT escapes: \\ \, \; and \n.
function unescapeIcsText(s: string): string {
  return s.replace(/\\([\\,;nN])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));
}

// UTC offset in minutes (wall clock = UTC + offset) of an IANA zone at an instant. An unknown
// TZID falls back to 0 (UTC) rather than guessing an offset.
function tzOffsetMinutes(tz: string, atUtc: Date): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(atUtc);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
    const hour = get("hour") % 24; // hour12:false can format midnight as "24"
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), hour, get("minute"), get("second"));
    return Math.round((asUtc - atUtc.getTime()) / 60_000);
  } catch {
    return 0;
  }
}

// Wall-clock fields held in a UTC Date ("naive"), so stepping days/months never shifts with DST.
function parseNaive(value: string): { naive: Date; utc: boolean } | null {
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return null;
  const [, y, mo, d, h = "0", mi = "0", s = "0", z] = m;
  return { naive: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)), utc: !!z };
}

// Converts a naive wall time in `tz` to an instant. Wrong by up to an hour inside a DST gap or overlap.
function naiveToInstant(naive: Date, tz?: string): Date {
  if (!tz) return naive;
  return new Date(naive.getTime() - tzOffsetMinutes(tz, naive) * 60_000);
}

export function parseIcsDate(value: string, tz?: string): Date | null {
  const p = parseNaive(value);
  if (!p) return null;
  return p.utc ? p.naive : naiveToInstant(p.naive, tz);
}

function parseRrule(rrule: string) {
  const get = (k: string) => rrule.match(new RegExp(`(?:^|;)${k}=([^;]+)`))?.[1];
  return {
    freq: get("FREQ"),
    interval: Math.max(1, parseInt(get("INTERVAL") || "1", 10) || 1),
    byday: get("BYDAY")?.split(","),
    bymonthday: get("BYMONTHDAY")?.split(",").map(Number),
    until: get("UNTIL"),
    count: get("COUNT") ? parseInt(get("COUNT")!, 10) : undefined,
  };
}

function parseUntil(until: string | undefined): Date | null {
  const m = until?.match(/^(\d{4})(\d{2})(\d{2})/);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 23, 59, 59)) : null;
}

function sameDay(a: Date, b: Date): boolean {
  return a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth() && a.getUTCDate() === b.getUTCDate();
}

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

type Rule = ReturnType<typeof parseRrule>;

// Ascending naive occurrences from DTSTART. Stops once a period starts after `stopAfter` (ms).
function* candidates(r: Rule, start: Date, stopAfter: number): Generator<Date> {
  const tod = ((start.getUTCHours() * 60 + start.getUTCMinutes()) * 60 + start.getUTCSeconds()) * 1000;
  const at = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d) + tod);

  if (r.freq === "DAILY") {
    for (let t = start.getTime(); t <= stopAfter; t += r.interval * DAY_MS) yield new Date(t);
  } else if (r.freq === "WEEKLY") {
    // Weeks start on Monday; INTERVAL counts whole weeks from the one holding DTSTART.
    const mondayOffset = (d: Date) => (d.getUTCDay() + 6) % 7;
    const offsets = r.byday?.length
      ? r.byday
          .map((d) => DAY_INDEX[d.replace(/[^A-Z]/g, "")])
          .filter((i) => i !== undefined)
          .map((i) => (i + 6) % 7)
          .sort((a, b) => a - b)
      : [mondayOffset(start)];
    const monday = start.getTime() - mondayOffset(start) * DAY_MS;
    for (let w = monday; w <= stopAfter; w += 7 * r.interval * DAY_MS) {
      for (const off of offsets) {
        const t = w + off * DAY_MS;
        if (t >= start.getTime()) yield new Date(t);
      }
    }
  } else if (r.freq === "MONTHLY") {
    const byday = r.byday?.map((tok) => tok.match(/^([+-]?\d+)?([A-Z]{2})$/)).filter((m): m is RegExpMatchArray => !!m);
    for (let i = 0; ; i += r.interval) {
      const y = start.getUTCFullYear() + Math.floor((start.getUTCMonth() + i) / 12);
      const m = (start.getUTCMonth() + i) % 12;
      if (Date.UTC(y, m, 1) > stopAfter) return;
      const dim = daysInMonth(y, m);
      let days: number[];
      if (byday?.length) {
        const set = new Set<number>();
        for (const [, ord, code] of byday) {
          const dow = DAY_INDEX[code];
          if (dow === undefined) continue;
          const matches: number[] = [];
          for (let d = 1; d <= dim; d++) if (new Date(Date.UTC(y, m, d)).getUTCDay() === dow) matches.push(d);
          if (!ord) matches.forEach((d) => set.add(d));
          else {
            const n = parseInt(ord, 10);
            const d = n > 0 ? matches[n - 1] : matches[matches.length + n];
            if (d !== undefined) set.add(d);
          }
        }
        days = [...set];
      } else {
        days = (r.bymonthday?.length ? r.bymonthday : [start.getUTCDate()]).map((d) => (d < 0 ? dim + 1 + d : d));
      }
      for (const d of days.filter((d) => d >= 1 && d <= dim).sort((a, b) => a - b)) {
        const t = at(y, m, d);
        if (t >= start) yield t;
      }
    }
  } else if (r.freq === "YEARLY") {
    // Same month and day each year (birthdays, anniversaries). BYMONTH/BYDAY are not applied.
    for (let y = start.getUTCFullYear(); Date.UTC(y, 0, 1) <= stopAfter; y += r.interval) {
      const t = at(y, start.getUTCMonth(), start.getUTCDate());
      if (t.getUTCMonth() === start.getUTCMonth()) yield t; // skips Feb 29 in non-leap years
    }
  }
}

/** Occurrences of a recurring event whose start falls in [windowStart, windowEnd]. */
export function expandOccurrences(ev: RawEvent, windowStart: Date, windowEnd: Date, skip: Date[] = []): Date[] {
  const first = parseNaive(ev.dtstart!);
  if (!first) return [];
  const r = parseRrule(ev.rrule!);
  const until = parseUntil(r.until);
  const toInstant = (naive: Date) => (first.utc ? naive : naiveToInstant(naive, ev.tz));
  const excluded = [...ev.exdates.map((d) => parseIcsDate(d, ev.tz)), ...skip].filter((d): d is Date => d !== null);
  const lastWanted = Math.min(windowEnd.getTime(), until?.getTime() ?? Infinity);

  const out: Date[] = [];
  let count = 0;
  for (const naive of candidates(r, first.naive, lastWanted + 2 * DAY_MS)) {
    if (r.count !== undefined && count >= r.count) break;
    const instant = toInstant(naive);
    if (instant.getTime() > lastWanted) break;
    count++;
    if (instant >= windowStart && !excluded.some((x) => sameDay(x, instant))) out.push(instant);
  }
  return out;
}

// NAME;PARAM=x;PARAM="y":value
const PROPERTY = /^([A-Za-z-]+)((?:;(?:"[^"]*"|[^:;"])*)*):(.*)$/;

export function parseIcs(ics: string, daysAhead: number, now = new Date()): CalendarEvent[] {
  const events: RawEvent[] = [];
  let cur: RawEvent | null = null;

  for (const raw of unfoldLines(ics)) {
    const line = raw.trim();
    if (line === "BEGIN:VEVENT") {
      cur = { allDay: false, exdates: [] };
      continue;
    }
    if (line === "END:VEVENT") {
      if (cur && (cur.summary || cur.dtstart)) events.push(cur);
      cur = null;
      continue;
    }
    const m = cur && line.match(PROPERTY);
    if (!cur || !m) continue;
    const name = m[1].toUpperCase();
    const [params, value] = [m[2], m[3]];
    const tzid = params.match(/TZID=("[^"]*"|[^:;]+)/)?.[1]?.replace(/"/g, "");

    switch (name) {
      case "UID":
        cur.uid = value;
        break;
      case "SUMMARY":
        cur.summary = unescapeIcsText(value);
        break;
      case "LOCATION":
        cur.location = unescapeIcsText(value);
        break;
      case "DTSTART":
        cur.allDay = /VALUE=DATE(?!-TIME)/.test(params) || /^\d{8}$/.test(value);
        cur.dtstart = value;
        if (tzid) cur.tz = tzid;
        break;
      case "DTEND":
        cur.dtend = value;
        break;
      case "RRULE":
        cur.rrule = value;
        break;
      case "EXDATE":
        cur.exdates.push(...value.split(","));
        break;
      case "RECURRENCE-ID":
        cur.recurrenceId = value;
        if (tzid && !cur.tz) cur.tz = tzid;
        break;
    }
  }

  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const horizon = new Date(startOfToday.getTime() + daysAhead * DAY_MS);

  // A moved or edited instance is its own VEVENT with RECURRENCE-ID; the master must not also emit it.
  const replaced = new Map<string, Date[]>();
  for (const ev of events) {
    const at = ev.uid && ev.recurrenceId ? parseIcsDate(ev.recurrenceId, ev.tz) : null;
    if (at) replaced.set(ev.uid!, [...(replaced.get(ev.uid!) ?? []), at]);
  }

  const result: CalendarEvent[] = [];
  for (const ev of events) {
    const start = ev.dtstart ? parseIcsDate(ev.dtstart, ev.tz) : null;
    const end = ev.dtend ? parseIcsDate(ev.dtend, ev.tz) : null;
    const durationMs = start && end ? end.getTime() - start.getTime() : null;
    const summary = ev.summary || "(untitled)";

    if (ev.rrule) {
      // Widen the window back by the duration so an occurrence still running today is included.
      const from = new Date(startOfToday.getTime() - Math.max(durationMs ?? 0, 0));
      for (const occ of expandOccurrences(ev, from, horizon, replaced.get(ev.uid ?? "") ?? [])) {
        const occEnd = durationMs !== null ? new Date(occ.getTime() + durationMs) : null;
        if (occ >= startOfToday || (occEnd && occEnd > startOfToday)) {
          result.push({ summary, start: occ, end: occEnd, allDay: ev.allDay, location: ev.location });
        }
      }
    } else if (start && start <= horizon && (start >= startOfToday || (end && end > startOfToday))) {
      result.push({ summary, start, end, allDay: ev.allDay, location: ev.location });
    }
  }

  return result.sort((a, b) => (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0));
}
