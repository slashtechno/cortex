// A calendar behind the connections port: one read-only tool over the calendar's private .ics link. node-ical parses it and expands repeats.
import { DAY_MS } from "@cortex/shared";
import ical from "node-ical";
import { NeedsAuth, type CallResult, type ConnectionTarget, type Connections, type RemoteTool } from "../../ports/connections.ts";
import { guardedFetch, readCapped, type Guard } from "../../net/fetch.ts";
import { allowingHost } from "../../net/ssrf.ts";

const FETCH_MS = 20_000;
// Page sizes: a narrower range or the text filter reaches the rest.
const MAX_EVENTS = 100;
const MAX_DAYS = 366;

const TOOLS: RemoteTool[] = [
  {
    name: "events",
    description: "Lists calendar events between two dates, soonest first. Defaults to the next 7 days. Read-only.",
    schema: {
      type: "object",
      properties: {
        from: { type: "string", description: "A date or time, such as 2026-03-01." },
        to: { type: "string", description: "A date or time; at most a year after from." },
        text: { type: "string", description: "Only events whose title, place or notes have these words." },
      },
    },
    readOnly: true,
    destructive: false,
    openWorld: false,
  },
];

const when = (d: Date, fullDay: boolean) => (fullDay ? d.toISOString().slice(0, 10) : `${d.toISOString().slice(0, 16).replace("T", " ")}Z`);
const plain = (v: unknown): string => (typeof v === "string" ? v : v && typeof v === "object" && "val" in v ? String((v as { val: unknown }).val) : "");

/** `maxBytes`: the largest .ics file read (`calendarMb`); the whole calendar is parsed in memory. */
export function calendar(o: { guard: Guard; maxBytes: () => number }): Connections {
  const fetchFor = (t: ConnectionTarget) => guardedFetch(t.allowHost ? allowingHost(t.allowHost, async (u) => (await o.guard(u)) as URL) : o.guard);

  /** The link is the credential, so no error repeats it. */
  async function load(t: ConnectionTarget, signal?: AbortSignal) {
    if (!t.secret) throw new Error("This calendar has no link saved.");
    const res = await fetchFor(t)(t.secret.replace(/^webcal/i, "http"), { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(FETCH_MS)]) : AbortSignal.timeout(FETCH_MS) });
    if (!res.ok) throw new Error(`The calendar's server answered ${res.status}.`);
    const max = o.maxBytes();
    const { bytes, cut } = await readCapped(res, max);
    if (cut) throw new Error(`The calendar is larger than ${max / 1024 ** 2} MB (Settings, Limits).`);
    const text = new TextDecoder().decode(bytes);
    if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("That link did not return a calendar (.ics).");
    return ical.sync.parseICS(text);
  }

  return {
    async listTools(t, signal) {
      await load(t, signal);
      return TOOLS;
    },
    async call(t, tool, args, signal): Promise<CallResult> {
      if (tool !== "events") return { ok: false, output: `The calendar connection has no ${tool} tool.` };
      const from = typeof args.from === "string" ? new Date(args.from) : new Date();
      // A bare date as the end means through that day.
      const to = typeof args.to === "string" ? new Date(new Date(args.to).getTime() + (/^\d{4}-\d{2}-\d{2}$/.test(args.to.trim()) ? DAY_MS - 1 : 0)) : new Date(from.getTime() + 7 * DAY_MS);
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return { ok: false, output: "from and to take a date, such as 2026-03-01." };
      if (to < from || to.getTime() - from.getTime() > MAX_DAYS * DAY_MS) return { ok: false, output: "to must be after from, and at most a year later." };
      const words = typeof args.text === "string" ? args.text.toLowerCase().trim() : "";
      const data = await load(t, signal);
      const found = Object.values(data)
        .filter((e) => e?.type === "VEVENT")
        .flatMap((e) => ical.expandRecurringEvent(e, { from, to, expandOngoing: true }).map((i) => ({ i, e })))
        .filter(({ e, i }) => !words || [i.summary, e.location, e.description].some((v) => plain(v).toLowerCase().includes(words)))
        .sort((a, b) => a.i.start.getTime() - b.i.start.getTime());
      if (!found.length) return { ok: true, output: "No events in that range." };
      const lines = found.slice(0, MAX_EVENTS).map(({ i, e }) => {
        const place = plain(e.location);
        return `${when(i.start, i.isFullDay)} to ${when(i.end, i.isFullDay)} | ${plain(i.summary) || "(no title)"}${place ? ` | ${place}` : ""}`;
      });
      return { ok: true, output: `${found.length} events (start to end | title | place)${found.length > MAX_EVENTS ? `, the first ${MAX_EVENTS} shown` : ""}:\n${lines.join("\n")}` };
    },
    authorize: async () => {
      throw new NeedsAuth("A calendar link needs no sign-in.");
    },
    finishAuthorize: async () => {
      throw new NeedsAuth("A calendar link needs no sign-in.");
    },
  };
}
