// The live browser view: who holds control, what reaches the stream, and how the agent waits and re-reads.
import { afterEach, expect, test } from "bun:test";
import { createBrowserLive } from "../src/browser/live.ts";
import { fakeBrowser, fakeLiveUrl } from "../src/adapters/fake/browser.ts";
import { builtinTools } from "../src/tools/index.ts";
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

let handover = false;
const cleanups: (() => void)[] = [];

// Every viewer and hold is let go, so no idle timer re-arms into later test files.
afterEach(async () => {
  handover = false;
  for (const c of cleanups.splice(0)) c();
  await Bun.sleep(60);
});

function setup() {
  handover = false;
  const browser = fakeBrowser({ [PAGE]: '- button "Pay" [ref=e1]' });
  const streams: FakeStream[] = [];
  const live = createBrowserLive({ browser, waiting: () => handover, idleMs: () => 20, connect: (url) => (streams.push(new FakeStream(url)), streams.at(-1) as unknown as WebSocket) });
  const viewer = (id?: string) => {
    const got: Record<string, unknown>[] = [];
    const v = live.connect("t1", (m) => got.push(JSON.parse(m)), id);
    cleanups.push(() => (v.close(), live.handBack("t1")));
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

  a.send({ type: "control", take: false });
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
  await expect(wait).rejects.toThrow("stopped");
});

test("an upgrade to the live view needs Cortex's own origin", async () => {
  await using r = rig([]);
  const t = r.store.createTask({ model: "fake" });
  const upgrade = (origin?: string) =>
    r.api.request(`http://localhost/api/tasks/${t.id}/browser`, { headers: { host: "localhost", upgrade: "websocket", connection: "Upgrade", ...(origin ? { origin } : {}) } });
  expect((await upgrade("http://p3000.localhost")).status).toBe(403);
  expect((await upgrade()).status).toBe(403);
  // The right origin passes the check and meets the sign-in gate.
  expect((await upgrade("http://localhost")).status).toBe(401);
});

test("a dropped viewer keeps control until it comes back, another device takes it, or the run stops", async () => {
  const { browser, live, streams, viewer } = setup();
  await browser.open("t1", PAGE, AbortSignal.timeout(1000));
  const a = viewer("panel-aaaa");
  await tick();
  streams[0]!.open();
  a.send({ type: "control", take: true, width: 390, height: 700, scale: 2 });
  await tick();
  a.close();
  await Bun.sleep(20);
  const back = viewer("panel-aaaa");
  await tick();
  streams[1]!.open();
  expect(back.last("state")).toMatchObject({ control: "you" });
  expect(browser.calls.filter((c) => c.includes("reset"))).toEqual([]);
  back.send(mouse);
  expect(streams[1]!.sent).toEqual([mouse]);

  // Another device takes over from a holder that is away.
  back.close();
  const other = viewer("panel-bbbb");
  await tick();
  streams[2]!.open();
  expect(other.last("state")).toMatchObject({ control: "other" });
  other.send({ type: "control", take: true, width: 800, height: 600, scale: 1 });
  await tick();
  expect(other.last("state")).toMatchObject({ control: "you" });

  // A stopped run ends a hold whose viewer is gone.
  other.close();
  const stop = new AbortController();
  const wait = live.whenFree("t1", stop.signal, () => {});
  await tick();
  stop.abort(new Error("stopped"));
  await expect(wait).rejects.toThrow("stopped");
  await tick();
  await live.whenFree("t1", AbortSignal.timeout(1000), () => {});
  expect(browser.calls.at(-1)).toBe(`t1 user ${JSON.stringify({ kind: "reset" })}`);
});

test("a hold on a browser that closed does not keep the agent waiting", async () => {
  const { browser, live, streams, viewer } = setup();
  await browser.open("t1", PAGE, AbortSignal.timeout(1000));
  const a = viewer();
  await tick();
  streams[0]!.open();
  a.send({ type: "control", take: true, width: 390, height: 700, scale: 2 });
  await tick();
  a.close();
  await browser.close("t1");
  let waited = false;
  await live.whenFree("t1", AbortSignal.timeout(1000), () => (waited = true));
  expect(waited).toBe(false);
  expect(live.stale("t1")).toBe(true);
});

test("a step that starts while control is being let go waits for the page to be back at the agent's size", async () => {
  const { browser, live, streams, viewer } = setup();
  await browser.open("t1", PAGE, AbortSignal.timeout(1000));
  const a = viewer();
  await tick();
  streams[0]!.open();
  a.send({ type: "control", take: true, width: 390, height: 700, scale: 2 });
  await tick();
  a.send({ type: "control", take: false });
  await live.whenFree("t1", AbortSignal.timeout(1000), () => {});
  expect(browser.calls.at(-1)).toBe(`t1 user ${JSON.stringify({ kind: "reset" })}`);
});

test("a browser closes once nobody watches, holds or waits on it, and not before", async () => {
  const { browser, live, viewer } = setup();
  await browser.open("t1", PAGE, AbortSignal.timeout(1000));
  const a = viewer();
  live.refresh("t1");
  await Bun.sleep(50);
  expect(browser.calls).not.toContain("t1 close");

  handover = true;
  a.close();
  await Bun.sleep(50);
  expect(browser.calls).not.toContain("t1 close");

  handover = false;
  await Bun.sleep(50);
  expect(browser.calls).toContain("t1 close");
});

test("a step that fails still shows its browser and starts its idle time, and none closes during a step", async () => {
  const { browser, live, streams, viewer } = setup();
  const tool = builtinTools().get("browser")!;
  const slow = {
    ...browser,
    async open(...a: Parameters<typeof browser.open>) {
      await browser.open(...a);
      await Bun.sleep(60);
      throw new Error("The page took too long.");
    },
  };
  const ctx = { task: { id: "t1" }, browser: slow, signal: AbortSignal.timeout(2000), onOutput: () => {}, services: { browser: live } } as never;
  const open = () => tool.run(tool.schema.parse({ action: "open", url: PAGE }), ctx);
  const a = viewer();
  await tick();
  await expect(open()).rejects.toThrow("too long");
  await tick();
  expect(streams).toHaveLength(1);

  // Its idle time from here would end during the next step.
  a.close();
  await expect(open()).rejects.toThrow("too long");
  expect(browser.calls).not.toContain("t1 close");
  await Bun.sleep(50);
  expect(browser.calls).toContain("t1 close");
});
