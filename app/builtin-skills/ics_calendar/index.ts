import { z } from "zod";
import { getSecret } from "../../../app/src/skills/getSecret.ts";
import { safeFetch } from "../../../app/src/net/safeFetch.ts";
import { parseIcs } from "./ics.ts";

export { parseIcs, unfoldLines, expandOccurrences } from "./ics.ts";

// CALENDAR_ICS_URL is optional: a call can pass icsUrl instead.
export const REQUIRES = { secrets: ["CALENDAR_ICS_URL"] };

// icsUrl is model-supplied and this tool is "sandboxed" (never classifier-reviewed), so safeFetch's
// SSRF and redirect checks are the only guard against reads of the app container's internal network.
export async function fetchIcsSafely(startUrl: string): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const result = await safeFetch(startUrl);
  if (!result.ok) return { ok: false, error: result.error! };
  if (result.status! < 200 || result.status! >= 300) {
    return { ok: false, error: `Failed to fetch calendar feed: HTTP ${result.status}` };
  }
  return { ok: true, text: result.body! };
}

export const TOOLS = [
  {
    name: "calendar_events",
    description:
      "Fetch upcoming events from an ICS calendar feed (e.g. Google Calendar's 'Secret address in iCal format'). Returns events from today through the next N days, sorted by start time, each with summary, start/end (end is null if the feed didn't specify one), all-day flag, and optional location. Recurring events (RRULE FREQ=DAILY/WEEKLY/MONTHLY/YEARLY) are expanded into individual occurrences; YEARLY repeats on DTSTART's month and day. Floating times with no timezone are treated as UTC. Args: icsUrl (string, optional): URL to the calendar's ICS feed; if omitted, uses the CALENDAR_ICS_URL optional secret; if neither is set, returns null. daysAhead (number, optional, default 3, max 365): how many days of upcoming events to include.",
    inputSchema: z.object({
      icsUrl: z.string().optional().describe("URL to the calendar's ICS feed. If omitted, uses the CALENDAR_ICS_URL optional secret; if neither is set, returns null."),
      daysAhead: z.number().optional().describe("How many days of upcoming events to include. Default 3, max 365."),
    }),
    trust: "sandboxed",
    execute: async ({ icsUrl, daysAhead }: { icsUrl?: string; daysAhead?: number }) => {
      const url = icsUrl ?? (await getSecret("CALENDAR_ICS_URL", { optional: true }));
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
