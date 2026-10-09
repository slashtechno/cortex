import { expect, test } from "bun:test";
import { makePatch, type ChatView } from "@cortex/shared";
import { defaultBackoffMs, followChatView, type EventSourceLike } from "./chatViewStream.ts";

const view = (items: ChatView["items"], status: ChatView["status"] = "RUNNING"): ChatView => ({
  sessionId: "s", status, items, queued: [], usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
});
const user = (id: string, text: string) => ({ kind: "user" as const, id, text });
const assistant = (id: string, text: string, streaming: boolean) => ({ kind: "assistant" as const, id, text, streaming });

class FakeSource implements EventSourceLike {
  onopen: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  closed = false;
  listeners: Record<string, (e: { data: string }) => void> = {};
  addEventListener(type: string, l: (e: { data: string }) => void) {
    this.listeners[type] = l;
  }
  close() {
    this.closed = true;
  }
  emit(patch: object) {
    this.listeners.view!({ data: JSON.stringify(patch) });
  }
}

function setup() {
  const sources: FakeSource[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const views: ChatView[] = [];
  const states: boolean[] = [];
  const stop = followChatView("/stream", { onView: (v) => views.push(v), onConnection: (c) => states.push(c) }, {
    open: () => {
      const s = new FakeSource();
      sources.push(s);
      return s;
    },
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    clearTimer: () => {},
  });
  return { sources, timers, views, states, stop };
}

test("patches rebuild the same view the server holds", () => {
  const { sources, views } = setup();
  const v1 = view([user("1", "hi"), assistant("2", "Hel", true)]);
  const v2 = view([user("1", "hi"), assistant("2", "Hello", true)]);
  const v3 = view([user("1", "hi"), assistant("2", "Hello", false), assistant("3", "more", true)], "FINISHED");
  sources[0]!.emit(makePatch(null, v1));
  sources[0]!.emit(makePatch(v1, v2));
  sources[0]!.emit(makePatch(v2, v3));
  expect(views.at(-1)).toEqual(v3);
});

test("after a drop it reconnects with backoff and the full view replaces the old one", () => {
  const { sources, timers, views, states } = setup();
  const v1 = view([user("1", "hi")]);
  sources[0]!.onopen!(null);
  sources[0]!.emit(makePatch(null, v1));
  sources[0]!.onerror!(null);
  expect(states).toEqual([true, false]);
  expect(sources[0]!.closed).toBe(true);
  expect(timers[0]!.ms).toBe(defaultBackoffMs(0));

  timers[0]!.fn();
  const v2 = view([user("1", "hi"), assistant("2", "back", false)], "FINISHED");
  sources[1]!.onopen!(null);
  sources[1]!.emit(makePatch(null, v2)); // the server starts every connection from item 0
  expect(views.at(-1)).toEqual(v2);
  expect(states.at(-1)).toBe(true);
});

test("backoff grows while the server is down and resets once connected", () => {
  const { sources, timers } = setup();
  sources[0]!.onerror!(null);
  timers[0]!.fn();
  sources[1]!.onerror!(null);
  expect(timers.map((t) => t.ms)).toEqual([500, 1000]);
  timers[1]!.fn();
  sources[2]!.onopen!(null);
  sources[2]!.onerror!(null);
  expect(timers[2]!.ms).toBe(500);
  expect(defaultBackoffMs(20)).toBe(8000);
});

test("closing stops reconnecting", () => {
  const { sources, timers, stop } = setup();
  stop();
  expect(sources[0]!.closed).toBe(true);
  sources[0]!.onerror?.(null);
  expect(timers.length).toBe(0);
});
