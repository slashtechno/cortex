import { z } from "zod";
import { getOptionalSecret } from "../../../app/src/skills/getSecret.ts";
import { resolvesToBlockedAddress } from "../../../app/src/net/ssrfGuard.ts";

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

// RFC 5545 §3.1: a long logical line is "folded" across physical lines, each continuation
// starting with exactly one space or tab. Unfolding has to run on the RAW lines, before anything
// trims leading whitespace — a previous version trimmed first, which destroys the one signal
// ("does this line start with whitespace?") that says it's a continuation, silently truncating any
// wrapped SUMMARY/RRULE/etc. that real calendar exports (Google, Outlook) routinely produce.
function unfoldLines(ics: string): string[] {
  const raw = ics.split(/\r\n|\r|\n/);
  const out: string[] = [];
  for (const line of raw) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && out.length > 0) {
      out[out.length - 1] += line.slice(1);
    } else {
      out.push(line);
    }
  }
  return out;
}

// RFC 5545 §3.3.11: TEXT values escape comma/semicolon/backslash and encode a literal newline as
// "\n" — left un-escaped, a summary like "Lunch\, then gym" would render with a visible backslash,
// and one containing an embedded newline would show a literal "\n" instead of a line break.
function unescapeIcsText(s: string): string {
  return s.replace(/\\([\\,;nN])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));
}

// Resolves an IANA zone's UTC offset (minutes, wall-clock = UTC + offset) at a given instant,
// correctly following DST — replaces a previous version that hardcoded "America/Chicago" as a
// fixed -6, which was wrong for roughly half the year (Chicago is UTC-5 during CDT) and silently
// wrong for anyone whose feed uses a different TZID entirely. Falls back to 0 (treat as UTC) for a
// TZID Intl doesn't recognize, rather than guessing — a wrong-but-plausible offset is worse than an
// event landing on the right day in the wrong zone's terms.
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
    const hour = get("hour") % 24; // Intl's hour12:false can format midnight as "24"
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), hour, get("minute"), get("second"));
    return Math.round((asUtc - atUtc.getTime()) / 60_000);
  } catch {
    return 0; // unrecognized TZID (custom VTIMEZONE name, typo) — safer to assume UTC than guess
  }
}

function parseIcsDate(value: string, tz?: string): Date | null {
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return null;
  const [, y, mo, d, h = "0", mi = "0", s = "0", z] = m;
  const naiveUtc = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s));
  if (z || !tz) return naiveUtc; // explicit UTC, or a floating time with no zone to resolve against
  // Two-pass: get the zone's offset near this instant using the naive guess, then apply it — the
  // one place this can be off by up to an hour is a DST transition's own dead/repeated zone, an
  // accepted edge case rather than implementing full tz-database transition lookups by hand.
  const offset = tzOffsetMinutes(tz, naiveUtc);
  return new Date(naiveUtc.getTime() - offset * 60_000);
}

function parseRrule(rrule: string) {
  const get = (k: string) => {
    const m = rrule.match(new RegExp(`(?:^|;)${k}=([^;]+)`));
    return m ? m[1] : undefined;
  };
  return {
    freq: get("FREQ"),
    interval: parseInt(get("INTERVAL") || "1", 10),
    byday: get("BYDAY")?.split(","),
    bymonthday: get("BYMONTHDAY")?.split(",").map(Number),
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

const FAR_FUTURE = new Date(8_640_000_000_000_000);

/** Expand a recurring event into concrete occurrences within [start, end]. */
function expandOccurrences(ev: RawEvent, windowStart: Date, windowEnd: Date): Date[] {
  const start = parseIcsDate(ev.dtstart!, ev.tz);
  if (!start) return [];
  const r = parseRrule(ev.rrule!);
  const until = parseUntil(r.until) ?? FAR_FUTURE;
  const out: Date[] = [];
  const exdates = ev.exdates.map((d) => parseIcsDate(d, ev.tz)).filter((d): d is Date => d !== null);
  const isExcluded = (d: Date) => exdates.some((x) => sameDay(x, d));

  if (r.freq === "WEEKLY") {
    const interval = r.interval || 1;
    let count = 0;
    for (let d = new Date(start); d <= until; d.setUTCDate(d.getUTCDate() + 7 * interval)) {
      if (r.byday?.length) {
        for (const bd of r.byday) {
          const target = new Date(d);
          target.setUTCDate(d.getUTCDate() + ((DAY_INDEX[bd] - d.getUTCDay() + 7) % 7));
          if (target < start) continue;
          if (r.count && count >= r.count) break;
          if (target >= windowStart && target <= windowEnd && !isExcluded(target)) out.push(new Date(target));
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
    for (let d = new Date(start); d <= until; d.setUTCDate(d.getUTCDate() + interval)) {
      if (r.count && count >= r.count) break;
      if (d >= windowStart && d <= windowEnd && !isExcluded(d)) out.push(new Date(d));
      count++;
    }
  } else if (r.freq === "MONTHLY") {
    // Supports the common cases only: a fixed day-of-month (BYMONTHDAY, or DTSTART's own day when
    // BYMONTHDAY is absent). Deliberately does NOT support BYDAY-in-MONTHLY ("the third Tuesday of
    // each month") — that needs ordinal weekday-of-month math RFC 5545 layers on top, and is rare
    // enough in practice that silently getting it wrong would be worse than this comment.
    const interval = r.interval || 1;
    const days = r.bymonthday?.length ? r.bymonthday : [start.getUTCDate()];
    let count = 0;
    outer: for (
      let m = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
      m <= until;
      m.setUTCMonth(m.getUTCMonth() + interval)
    ) {
      for (const day of days) {
        const d = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth(), day, start.getUTCHours(), start.getUTCMinutes()));
        if (d.getUTCMonth() !== m.getUTCMonth()) continue; // day doesn't exist in this month (e.g. 31st in Feb)
        if (d < start) continue;
        if (r.count && count >= r.count) break outer;
        if (d >= windowStart && d <= windowEnd && !isExcluded(d)) out.push(d);
        count++;
      }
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
): Array<{ summary: string; start: Date | null; end: Date | null; allDay: boolean; location?: string }> {
  const lines = unfoldLines(ics).map((l) => l.trim());
  const events: RawEvent[] = [];
  let inEvent = false;
  let cur: RawEvent | null = null;

  for (const line of lines) {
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

    if (line.startsWith("SUMMARY:")) cur.summary = unescapeIcsText(line.slice(8));
    else if (line.startsWith("LOCATION:")) cur.location = unescapeIcsText(line.slice(9));
    else if (line.startsWith("DTSTART")) {
      const val = line.split(":")[1];
      cur.allDay = /VALUE=DATE(?!-TIME)/.test(line) || /^\d{8}$/.test(val ?? "");
      cur.dtstart = val;
      const tzm = line.match(/TZID=([^:;]+)/);
      if (tzm) cur.tz = tzm[1];
    } else if (line.startsWith("DTEND")) {
      cur.dtend = line.split(":")[1];
    } else if (line.startsWith("RRULE:")) {
      cur.rrule = line.slice(6);
    } else if (line.startsWith("EXDATE")) {
      const val = line.split(":")[1];
      if (val) cur.exdates.push(...val.split(","));
    }
  }

  const now = new Date();
  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const horizon = new Date(startOfToday.getTime() + daysAhead * 86_400_000);

  const result: Array<{ summary: string; start: Date | null; end: Date | null; allDay: boolean; location?: string }> = [];

  for (const ev of events) {
    // A single occurrence's duration, reused for every expanded occurrence of a recurring event —
    // RRULE'd events carry one DTSTART/DTEND pair describing every occurrence's length, not a
    // separate end per occurrence.
    const singleStart = ev.dtstart ? parseIcsDate(ev.dtstart, ev.tz) : null;
    const singleEnd = ev.dtend ? parseIcsDate(ev.dtend, ev.tz) : null;
    const durationMs = singleStart && singleEnd ? singleEnd.getTime() - singleStart.getTime() : null;

    if (ev.rrule) {
      for (const occStart of expandOccurrences(ev, startOfToday, horizon)) {
        result.push({
          summary: ev.summary ? unescapeIcsText(ev.summary) : "(untitled)",
          start: occStart,
          end: durationMs !== null ? new Date(occStart.getTime() + durationMs) : null,
          allDay: ev.allDay,
          location: ev.location,
        });
      }
    } else if (singleStart && singleStart >= startOfToday && singleStart <= horizon) {
      result.push({
        summary: ev.summary || "(untitled)",
        start: singleStart,
        end: singleEnd,
        allDay: ev.allDay,
        location: ev.location,
      });
    }
  }

  return result.sort((a, b) => (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0));
}

const MAX_REDIRECTS = 5;

// This tool is trust: "sandboxed" — it never gets a tier-3 classifier review of its destination
// (that's what "sandboxed" means), and icsUrl is a model-supplied argument, so this function is
// the only thing standing between an arbitrary tool call and an SSRF read against the app
// container's own internal network (its own API, the Docker host, cloud metadata). Checking only
// the initial URL's hostname isn't enough: a plain `fetch(url)` follows redirects automatically,
// so a malicious/compromised feed could 302 to an internal address and bypass that check entirely
// — this was caught by a security review right after the first version shipped. `redirect:
// "manual"` stops fetch from auto-following, so every hop's Location header gets the SAME
// blocklist check as the original URL before being followed, bounded so a redirect loop can't hang
// the call forever.
//
// Residual, accepted gap: this checks the hostname's resolved address at validation time, then
// lets `fetch` do its own DNS resolution moments later — a DNS-rebinding attack (the record
// changes between the two lookups) could in principle slip through. Closing that fully means
// resolving the IP once and connecting directly to it (bypassing fetch's own resolver), which is a
// meaningfully bigger change for a gap that requires an attacker controlling DNS with sub-second
// timing — noted here rather than silently left unmentioned.
export async function fetchIcsSafely(startUrl: string): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      return { ok: false, error: "Invalid URL." };
    }
    if (!/^https?:$/.test(parsed.protocol)) {
      return { ok: false, error: "Only http/https URLs are supported." };
    }
    if (await resolvesToBlockedAddress(parsed.hostname)) {
      return { ok: false, error: "This calendar URL resolves to an internal/private address and cannot be fetched." };
    }
    let res: Response;
    try {
      res = await fetch(currentUrl, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
    } catch (err) {
      return { ok: false, error: `Failed to fetch calendar feed: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) return { ok: false, error: `Redirect (HTTP ${res.status}) with no Location header.` };
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    if (!res.ok) return { ok: false, error: `Failed to fetch calendar feed: HTTP ${res.status}` };
    return { ok: true, text: await res.text() };
  }
  return { ok: false, error: "Too many redirects." };
}

export const TOOLS = [
  {
    name: "calendar_events",
    description:
      "Fetch upcoming events from an ICS calendar feed (e.g. Google Calendar's 'Secret address in iCal format'). Returns events from today through the next N days, sorted by start time, each with summary, start/end (end is null if the feed didn't specify a duration), all-day flag, and optional location. Recurring events (RRULE FREQ=DAILY/WEEKLY/MONTHLY/YEARLY) are expanded into individual occurrences — MONTHLY only supports a fixed day-of-month, not 'third Tuesday'-style rules. Args: icsUrl (string, optional): URL to the calendar's ICS feed; if omitted, uses the CALENDAR_ICS_URL optional secret; if neither is set, returns null. daysAhead (number, optional, default 3, max 365): how many days of upcoming events to include.",
    inputSchema: z.object({
      icsUrl: z.string().optional().describe("URL to the calendar's ICS feed. If omitted, uses the CALENDAR_ICS_URL optional secret; if neither is set, returns null."),
      daysAhead: z.number().optional().describe("How many days of upcoming events to include. Default 3, max 365."),
    }),
    trust: "sandboxed",
    execute: async ({ icsUrl, daysAhead }: { icsUrl?: string; daysAhead?: number }) => {
      const url = icsUrl ?? (await getOptionalSecret("CALENDAR_ICS_URL"));
      if (!url || !/^https?:\/\//i.test(url)) {
        return null;
      }
      const boundedDaysAhead = Math.max(1, Math.min(daysAhead ?? 3, 365));
      const fetched = await fetchIcsSafely(url);
      if (!fetched.ok) return { error: fetched.error };
      return parseIcs(fetched.text, boundedDaysAhead);
    },
  },
];
