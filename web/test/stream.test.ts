// The live stream: snapshot, events, deltas, changed frames, reconnect after the browser gives up, and the silence watchdog.
import { afterAll, afterEach, beforeAll, expect, setSystemTime, test } from "bun:test";
import type { StreamFrame, TaskView } from "@cortex/shared";
import { installDom } from "./dom.ts";
import type { StreamState } from "../src/lib/stream.ts";

class FakeEventSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static all: FakeEventSource[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  listeners = new Map<string, () => void>();
  constructor(readonly url: string) {
    FakeEventSource.all.push(this);
  }
  addEventListener(type: string, fn: () => void) {
    this.listeners.set(type, fn);
  }
  close() {
    this.readyState = 2;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  send(f: StreamFrame) {
    this.onmessage?.({ data: JSON.stringify(f) });
  }
  fail(closed: boolean) {
    this.readyState = closed ? 2 : 0;
    this.onerror?.();
  }
}

const VIEW: TaskView = {
  seq: 1,
  epoch: 0,
  status: "running",
  run: { id: "r", trigger: "message", model: "m" },
  usage: { input: 0, cached: 0, output: 0 },
  asks: [],
  context: null,
  earlier: 0,
  live: null,
  items: [{ kind: "user", seq: 1, at: Date.now(), text: "hi" }],
};

let dom: ReturnType<typeof installDom>;
let openStream: typeof import("../src/lib/stream.ts").openStream;
const timers: { fn: () => void; at: number; id: number }[] = [];
let clock = 0;
let nextId = 1;
const realSet = globalThis.setTimeout;
const realClear = globalThis.clearTimeout;

beforeAll(async () => {
  dom = installDom();
  (globalThis as Record<string, unknown>).EventSource = FakeEventSource;
  // Timers the test advances by hand, so the watchdog and backoff run without waiting.
  globalThis.setTimeout = ((fn: () => void, ms = 0) => (timers.push({ fn, at: clock + ms, id: nextId }), nextId++)) as never;
  globalThis.clearTimeout = ((id: number) => {
    const i = timers.findIndex((t) => t.id === id);
    if (i >= 0) timers.splice(i, 1);
  }) as never;
  ({ openStream } = await import("../src/lib/stream.ts"));
});
afterAll(async () => {
  globalThis.setTimeout = realSet;
  globalThis.clearTimeout = realClear;
  delete (globalThis as Record<string, unknown>).EventSource;
  setSystemTime();
  await dom.uninstall();
});
afterEach(() => {
  FakeEventSource.all = [];
  timers.length = 0;
});

function advance(ms: number) {
  clock += ms;
  for (let t = timers.find((x) => x.at <= clock); t; t = timers.find((x) => x.at <= clock)) {
    timers.splice(timers.indexOf(t), 1);
    t.fn();
  }
}

function open(taskId: string | null = "t_1", before = false) {
  const states: StreamState[] = [];
  const changed: string[] = [];
  let drops = 0;
  const { close, prepend } = openStream({ taskId, before, onView: (s) => states.push(s), onChanged: (r, id) => changed.push(`${r}:${id}`), onDrop: () => drops++ });
  return { states, changed, close, prepend, drops: () => drops, last: () => states.at(-1)!, es: () => FakeEventSource.all.at(-1)! };
}

test("a snapshot, then events and deltas, fold into the view; changed frames reach the caller", () => {
  const s = open();
  expect(s.es().url).toBe("/api/stream?task=t_1");
  s.es().open();
  expect(s.last().connected).toBe(true);
  expect(s.changed).toEqual(["task:*"]);
  s.es().send({ type: "snapshot", view: VIEW });
  expect(s.last().view?.items).toHaveLength(1);
  s.es().send({ type: "delta", delta: { runId: "r", text: "Hel", thinking: "" } });
  expect(s.last().view?.live?.text).toBe("Hel");
  s.es().send({ type: "event", epoch: 0, event: { seq: 2, at: 2, type: "message.assistant", data: { runId: "r", text: "Hello", toolCalls: [], usage: { input: 3, cached: 0, output: 2 } } } });
  expect(s.last().view?.items.at(-1)).toMatchObject({ kind: "assistant", text: "Hello" });
  expect(s.last().view?.usage).toEqual({ input: 3, cached: 0, output: 2 });
  // An event from another epoch waits for the fresh snapshot.
  s.es().send({ type: "event", epoch: 1, event: { seq: 3, at: 3, type: "message.user", data: { text: "x", requestId: "q" } } });
  expect(s.last().view?.items).toHaveLength(2);
  s.es().send({ type: "changed", resource: "job", id: "j_1" });
  expect(s.changed).toEqual(["task:*", "job:j_1"]);
  s.close();
});

test("when the browser gives up (CLOSED), it reconnects with growing backoff and refreshes every list; a retrying error is left to the browser", () => {
  const s = open(null);
  expect(s.es().url).toBe("/api/stream");
  s.es().open();
  s.es().fail(false);
  expect(s.last().connected).toBe(false);
  expect(s.drops()).toBe(1);
  advance(10_000);
  expect(FakeEventSource.all).toHaveLength(1);
  s.es().fail(true);
  advance(499);
  expect(FakeEventSource.all).toHaveLength(1);
  advance(1);
  expect(FakeEventSource.all).toHaveLength(2);
  s.es().fail(true);
  advance(999);
  expect(FakeEventSource.all).toHaveLength(2);
  advance(1);
  expect(FakeEventSource.all).toHaveLength(3);
  // A successful open resets the backoff, and after a gap every list is refreshed.
  s.es().open();
  expect(s.changed).toEqual(["task:*", "*:*"]);
  s.es().fail(true);
  advance(500);
  expect(FakeEventSource.all).toHaveLength(4);
  s.close();
  s.es().fail(true);
  advance(20_000);
  expect(FakeEventSource.all).toHaveLength(4);
});

test("dropped means a made connection was lost: not a first one still being made, and a later task that cannot connect is dropped until it does", () => {
  const first = open();
  first.es().fail(true);
  expect(first.last().dropped).toBe(false);
  advance(500);
  first.es().open();
  first.es().fail(true);
  expect(first.last().dropped).toBe(true);
  first.close();
  const next = open("t_2", true);
  next.es().fail(true);
  expect(next.last().dropped).toBe(true);
  advance(500);
  next.es().open();
  expect(next.last().dropped).toBe(false);
  next.close();
});

test("35 s of silence counts as a dead connection and reconnects; pings keep it alive", () => {
  const s = open();
  s.es().open();
  advance(30_000);
  s.es().listeners.get("ping")!();
  advance(30_000);
  expect(FakeEventSource.all).toHaveLength(1);
  advance(5_000);
  expect(FakeEventSource.all).toHaveLength(2);
  expect(FakeEventSource.all[0]!.readyState).toBe(2);
  expect(s.last().connected).toBe(false);
  s.close();
});

test("a closed stream says nothing more: a late frame, a late page and a late error leave the view alone", () => {
  const s = open();
  s.es().open();
  s.es().send({ type: "snapshot", view: { ...VIEW, seq: 9, earlier: 3, items: [{ kind: "user", seq: 9, at: Date.now(), text: "hi" }] } });
  const before = s.states.length;
  s.close();
  s.es().send({ type: "delta", delta: { runId: "r", text: "late", thinking: "" } });
  // "Load earlier" answered after the user opened another task.
  s.prepend({ items: [{ kind: "user", seq: 2, at: Date.now(), text: "from the task left behind" }], earlier: 0 }, 0);
  s.es().fail(true);
  expect(s.states).toHaveLength(before);
});

test("a page joins the items in front, and one fetched before edit-and-retry rewrote the log is dropped", () => {
  const s = open();
  s.es().open();
  s.es().send({ type: "snapshot", view: { ...VIEW, seq: 9, earlier: 4, items: [{ kind: "user", seq: 9, at: Date.now(), text: "hi" }] } });
  expect(s.prepend({ items: [{ kind: "user", seq: 4, at: Date.now(), text: "older" }], earlier: 2 }, 0)).toBe(true);
  expect(s.last().view?.items.map((i) => i.seq)).toEqual([4, 9]);
  expect(s.last().view?.earlier).toBe(2);
  // The log was rewritten while the page was in flight: its numbers no longer mean anything.
  expect(s.prepend({ items: [{ kind: "user", seq: 2, at: Date.now(), text: "from the old log" }], earlier: 0 }, 1)).toBe(false);
  expect(s.last().view?.items.map((i) => i.seq)).toEqual([4, 9]);
  s.close();
});
