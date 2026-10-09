// Upcoming events from an ICS feed. Input: JSON on stdin { icsUrl?, daysAhead? }. CALENDAR_ICS_URL is used when icsUrl is omitted.
import { parseIcs } from "./ics.ts";

const input = JSON.parse((await Bun.stdin.text()) || "{}") as { icsUrl?: string; daysAhead?: number };
const url = input.icsUrl ?? process.env.CALENDAR_ICS_URL;
if (!url || !/^https?:\/\//i.test(url)) {
  console.log("null");
  process.exit(0);
}
const days = Math.max(1, Math.min(input.daysAhead ?? 3, 365));
const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
if (!res.ok) {
  console.log(JSON.stringify({ error: `Failed to fetch calendar feed: HTTP ${res.status}` }));
  process.exit(0);
}
console.log(JSON.stringify(parseIcs(await res.text(), days), null, 2));
