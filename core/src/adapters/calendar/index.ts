// A calendar behind the connections port: one read-only tool over the calendar's private .ics link. node-ical parses it and expands repeats.
import { DAY_MS, wallClock } from "@cortex/shared";
import { CalendarDate, parseAbsolute, parseDate, parseDateTime, toZoned } from "@internationalized/date";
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
        from: { type: "string", description: "A date or time on the user's clock, such as 2026-03-01." },
        to: { type: "string", description: "A date or time on the user's clock; at most a year after from." },
        text: { type: "string", description: "Only events whose title, place or notes have these words." },
      },
    },
    readOnly: true,
    destructive: false,
    openWorld: false,
  },
];

const pad = (n: number) => String(n).padStart(2, "0");
// node-ical places a whole day at midnight on the process's own clock, which need not be the user's.
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** When an occurrence starts or ends on the user's clock: a whole day by its date, so it is the same day whatever the process's zone. */
const instantOf = (d: Date, fullDay: boolean, zone: string) =>
  fullDay
    ? toZoned(new CalendarDate(d.getFullYear(), d.getMonth() + 1, d.getDate()), zone)
        .toDate()
        .getTime()
    : d.getTime();
const when = (d: Date, fullDay: boolean, zone: string) => (fullDay ? day(d) : wallClock(zone, d.getTime()));

const attempt = <T>(f: () => T): T | null => {
  try {
    return f();
  } catch {
    return null;
  }
};

/** An ISO time with an offset as itself; a date or a time with none on the user's clock; `end` makes a bare date mean through that day. */
function momentOf(s: string, zone: string, end: boolean): number {
  const t = s.trim().replace(" ", "T");
  const absolute = attempt(() => parseAbsolute(t, zone).toDate().getTime());
  if (absolute !== null) return absolute;
  const date = attempt(() => parseDate(t));
  if (date)
    return end
      ? toZoned(date.add({ days: 1 }), zone)
          .toDate()
          .getTime() - 1
      : toZoned(date, zone).toDate().getTime();
  return attempt(() => toZoned(parseDateTime(t), zone).toDate().getTime()) ?? Date.parse(s);
}
const plain = (v: unknown): string => (typeof v === "string" ? v : v && typeof v === "object" && "val" in v ? String((v as { val: unknown }).val) : "");

/** `maxBytes`: the largest .ics file read (`calendarMb`); the whole calendar is parsed in memory. `timeZone`: the user's, which dates are read and times written in. */
export function calendar(o: { guard: Guard; maxBytes: () => number; timeZone: () => string }): Connections {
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
      const zone = o.timeZone();
      const from = new Date(typeof args.from === "string" ? momentOf(args.from, zone, false) : Date.now());
      const to = new Date(typeof args.to === "string" ? momentOf(args.to, zone, true) : from.getTime() + 7 * DAY_MS);
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return { ok: false, output: "from and to take a date, such as 2026-03-01." };
      if (to < from || to.getTime() - from.getTime() > MAX_DAYS * DAY_MS) return { ok: false, output: "to must be after from, and at most a year later." };
      const words = typeof args.text === "string" ? args.text.toLowerCase().trim() : "";
      const data = await load(t, signal);
      const found = Object.values(data)
        .filter((e) => e?.type === "VEVENT")
        // A day either side, since a whole day is expanded on the process's clock; the window is then applied on the user's, its end exclusive.
        .flatMap((e) => ical.expandRecurringEvent(e, { from: new Date(from.getTime() - DAY_MS), to: new Date(to.getTime() + DAY_MS), expandOngoing: true }).map((i) => ({ i, e })))
        .map((x) => ({ ...x, start: instantOf(x.i.start, x.i.isFullDay, zone), end: instantOf(x.i.end, x.i.isFullDay, zone) }))
        .filter(({ start, end }) => start <= to.getTime() && Math.max(end, start + 1) > from.getTime())
        .filter(({ e, i }) => !words || [i.summary, e.location, e.description].some((v) => plain(v).toLowerCase().includes(words)))
        .sort((a, b) => a.start - b.start);
      if (!found.length) return { ok: true, output: "No events in that range." };
      const shown = found.slice(0, MAX_EVENTS).map(({ i, e, start }) => {
        const place = plain(e.location);
        const text = `${when(i.start, i.isFullDay, zone)} to ${when(i.end, i.isFullDay, zone)} | ${plain(i.summary) || "(no title)"}${place ? ` | ${place}` : ""}`;
        // Each occurrence is its own item to a watch, so a new or moved event counts as new.
        return { id: `id:${plain(e.uid)}@${start}`, text };
      });
      const head = `${found.length} events (start to end | title | place), times in ${zone}${found.length > MAX_EVENTS ? `, the first ${MAX_EVENTS} shown` : ""}:`;
      return { ok: true, output: [head, ...shown.map((x) => x.text)].join("\n"), items: shown };
    },
    authorize: async () => {
      throw new NeedsAuth("A calendar link needs no sign-in.");
    },
    finishAuthorize: async () => {
      throw new NeedsAuth("A calendar link needs no sign-in.");
    },
  };
}
