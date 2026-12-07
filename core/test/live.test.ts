// The live browser view: who holds control, what reaches the stream, and how the agent waits and re-reads.
import { expect, test } from "bun:test";
import { createBrowserLive } from "../src/browser/live.ts";
import { fakeBrowser, fakeLiveUrl } from "../src/adapters/fake/browser.ts";
import { rig } from "./helpers.ts";

const PAGE = "https://shop.test/";

class FakeStream {
  readyState = 0;
  sent: unknown[] = [];
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: () => void;
  constructor(readonly url: string) {}
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  send(s: string) {
    this.sent.push(JSON.parse(s));
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  push(m: object) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}

function setup() {
  const browser = fakeBrowser({ [PAGE]: '- button "Pay" [ref=e1]' });
  const streams: FakeStream[] = [];
  const live = createBrowserLive({ browser, connect: (url) => (streams.push(new FakeStream(url)), streams.at(-1) as unknown as WebSocket) });
  const viewer = () => {
    const got: Record<string, unknown>[] = [];
    const v = live.connect("t1", (m) => got.push(JSON.parse(m)));
    return { ...v, got, send: (m: object) => v.receive(JSON.stringify(m)), last: (type: string) => got.findLast((m) => m.type === type) };
  };
  return { browser, live, streams, viewer };
}

const tick = () => Bun.sleep(5);
const mouse = { type: "input_mouse", eventType: "mousePressed", x: 10, y: 20, button: "left", buttons: 1, clickCount: 1, modifiers: 0 };

test("a viewer opens a page with nothing open, takes control, and only its input reaches the stream, without extra fields", async () => {
  const { browser, streams, viewer } = setup();
  const a = viewer();
  const b = viewer();
  await tick();
  expect(a.last("state")).toEqual({ type: "state", open: false, last: null, control: null });

  a.send({ type: "step", step: { kind: "open", url: PAGE } });
  await tick();
  expect(streams.map((s) => s.url)).toEqual([fakeLiveUrl("t1"), fakeLiveUrl("t1")]);
  for (const s of streams) s.open();
  expect(a.last("state")).toMatchObject({ open: true, last: { url: PAGE } });

  // Watching only: input is dropped, acks pace the frames.
  a.send(mouse);
  a.send({ type: "ack", seq: 3 });
  expect(streams[0]!.sent).toEqual([{ type: "ack", seq: 3 }]);

  a.send({ type: "control", take: true, width: 390, height: 700, scale: 2 });
  await tick();
  expect(browser.calls.at(-1)).toBe(`t1 user ${JSON.stringify({ kind: "viewport", width: 390, height: 700, scale: 2 })}`);
  expect(a.last("state")).toMatchObject({ control: "you" });
  expect(b.last("state")).toMatchObject({ control: "other" });

  a.send({ ...mouse, evil: "--help" });
  a.send({ type: "config", maxFps: 120 });
  b.send(mouse);
  expect(streams[0]!.sent.at(-1)).toEqual(mouse);
  expect(streams[0]!.sent).toHaveLength(2);
  expect(streams[1]!.sent).toEqual([]);

  // Steps from a viewer without control are refused.
  b.send({ type: "step", step: { kind: "reload" } });
  await tick();
  expect(b.last("error")).toEqual({ type: "error", message: "Take control first." });

  streams[0]!.push({ type: "frame", seq: 1, data: "aGk=", metadata: { deviceWidth: 390, deviceHeight: 700, timestamp: 1 } });
  streams[0]!.push({ type: "tabs", tabs: [{ tabId: "t1", title: "Shop", url: PAGE, active: true, targetId: "x" }] });
  streams[0]!.push({ type: "command", action: "eval" });
  expect(a.got.slice(-2)).toEqual([
    { type: "frame", seq: 1, data: "aGk=", metadata: { deviceWidth: 390, deviceHeight: 700, timestamp: 1 } },
    { type: "tabs", tabs: [{ tabId: "t1", title: "Shop", url: PAGE, active: true }] },
  ]);
});

test("the agent waits while the user has control, then must read again before acting; letting go restores the page size", async () => {
  const { browser, live, streams, viewer } = setup();
  await browser.open("t1", PAGE, AbortSignal.timeout(1000));
  const a = viewer();
  await tick();
  streams[0]!.open();
  a.send({ type: "control", take: true, width: 800, height: 600, scale: 1 });
  await tick();

  let waited = 0;
  let free = false;
  const wait = live.whenFree("t1", AbortSignal.timeout(2000), () => waited++).then(() => (free = true));
  await tick();
  expect([waited, free]).toEqual([1, false]);

  a.close();
  await wait;
  expect(free).toBe(true);
  expect(live.stale("t1")).toBe(true);
  expect(browser.calls.at(-1)).toBe(`t1 user ${JSON.stringify({ kind: "reset" })}`);
  live.fresh("t1");
  expect(live.stale("t1")).toBe(false);
});

test("a stopped run stops waiting for the browser", async () => {
  const { browser, live, streams, viewer } = setup();
  await browser.open("t1", PAGE, AbortSignal.timeout(1000));
  const a = viewer();
  await tick();
  streams[0]!.open();
  a.send({ type: "control", take: true, width: 800, height: 600, scale: 1 });
  await tick();
  const stop = new AbortController();
  const wait = live.whenFree("t1", stop.signal, () => {});
  stop.abort(new Error("stopped"));
  expect(wait).rejects.toThrow("stopped");
});

test("an upgrade to the live view needs Cortex's own origin", async () => {
  const r = rig([]);
  const t = r.store.createTask({ model: "fake" });
  const upgrade = (origin?: string) =>
    r.api.request(`http://localhost/api/tasks/${t.id}/browser`, { headers: { host: "localhost", upgrade: "websocket", connection: "Upgrade", ...(origin ? { origin } : {}) } });
  expect((await upgrade("http://p3000.localhost")).status).toBe(403);
  expect((await upgrade()).status).toBe(403);
  // The right origin passes the check and meets the sign-in gate.
  expect((await upgrade("http://localhost")).status).toBe(401);
  r.close();
});
