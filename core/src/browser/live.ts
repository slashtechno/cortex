// The live browser view: who drives each task's browser, and the relay between a viewer and agent-browser's stream.
// While a viewer holds control the agent's steps wait; once it lets go, the agent reads the page again before acting on it.
import { z } from "zod";
import type { LiveControl, LiveServerMessage, LiveTab } from "@cortex/shared";
import type { Browser } from "../ports/browser.ts";

const STEP_MS = 60_000;
// A phone suspends a background tab's socket (to read a one-time code, say); control waits this long for it to come back.
const GRACE_MS = 45_000;

const Step = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open"), url: z.string().min(1).max(8000) }),
  z.object({ kind: z.enum(["back", "forward", "reload"]) }),
  z.object({ kind: z.literal("tab"), id: z.string().max(20) }),
  z.object({ kind: z.literal("text"), text: z.string().min(1).max(20_000) }),
  z.object({ kind: z.literal("viewport"), width: z.number(), height: z.number(), scale: z.number() }),
]);
const num = z.number().finite();
// Only the fields Chrome's input events read are passed on, so a viewer cannot send the stream any other command.
const Mouse = z.object({
  type: z.literal("input_mouse"),
  eventType: z.enum(["mousePressed", "mouseReleased", "mouseMoved", "mouseWheel"]),
  x: num,
  y: num,
  button: z.enum(["none", "left", "middle", "right"]),
  buttons: z.number().int().optional(),
  clickCount: z.number().int().min(0).max(3),
  deltaX: num.optional(),
  deltaY: num.optional(),
  modifiers: z.number().int().min(0).max(15),
});
const Key = z.object({
  type: z.literal("input_keyboard"),
  eventType: z.enum(["keyDown", "keyUp", "rawKeyDown", "char"]),
  key: z.string().max(40),
  code: z.string().max(40),
  text: z.string().max(8).optional(),
  windowsVirtualKeyCode: z.number().int().optional(),
  modifiers: z.number().int().min(0).max(15),
});
const Message = z.union([
  Mouse,
  Key,
  z.object({ type: z.literal("ack"), seq: z.number().int() }),
  z.object({ type: z.literal("control"), take: z.literal(true), width: num, height: num, scale: num }),
  z.object({ type: z.literal("control"), take: z.literal(false) }),
  z.object({ type: z.literal("step"), step: Step }),
  z.object({ type: z.literal("check") }),
]);

type Viewer = { id: string; send: (m: string) => void; upstream: WebSocket | null; open: boolean; attaching: boolean; closed: boolean };
/** Control belongs to a viewer id, so a reconnect from the same panel keeps it; `viewer` is null while it is away. */
type Hold = { id: string; viewer: Viewer | null; grace?: ReturnType<typeof setTimeout> };

export type BrowserLive = ReturnType<typeof createBrowserLive>;

/** `connect` opens the stream's WebSocket; tests pass their own. */
export function createBrowserLive(o: { browser: Browser; connect?: (url: string) => WebSocket; graceMs?: number }) {
  const viewers = new Map<string, Set<Viewer>>();
  const holders = new Map<string, Hold>();
  const releasing = new Map<string, Promise<void>>();
  const waiters = new Map<string, Set<() => void>>();
  const stale = new Set<string>();
  const dial = o.connect ?? ((url: string) => new WebSocket(url));

  const out = (v: Viewer, m: LiveServerMessage) => v.closed || v.send(JSON.stringify(m));
  const controlFor = (task: string, v: Viewer): LiveControl => (holders.get(task)?.id === v.id ? "you" : holders.has(task) ? "other" : null);
  const state = (task: string, v: Viewer) => out(v, { type: "state", open: v.open, last: o.browser.lastPage(task), control: controlFor(task, v) });
  const broadcast = (task: string) => {
    for (const v of viewers.get(task) ?? []) state(task, v);
  };

  function wake(task: string) {
    for (const w of waiters.get(task) ?? []) w();
    waiters.delete(task);
  }

  /** The viewer lets go: the page returns to the agent's size if a browser is still open, then the agent's waiting steps go on. One release runs at a time. */
  function release(task: string): Promise<void> {
    const h = holders.get(task);
    if (!h) return releasing.get(task) ?? Promise.resolve();
    clearTimeout(h.grace);
    holders.delete(task);
    stale.add(task);
    broadcast(task);
    // A reset on a closed session would start a new browser.
    const p = (async () => {
      if (await o.browser.live(task).catch(() => null)) await o.browser.user(task, { kind: "reset" }, AbortSignal.timeout(STEP_MS)).catch(() => {});
    })().finally(() => {
      releasing.delete(task);
      wake(task);
    });
    releasing.set(task, p);
    return p;
  }

  async function attach(task: string, v: Viewer) {
    if (v.upstream || v.attaching || v.closed) return;
    v.attaching = true;
    const url = await o.browser.live(task).catch(() => null);
    v.attaching = false;
    if (v.closed) return;
    if (!url) return state(task, v);
    const ws = dial(url);
    v.upstream = ws;
    ws.onopen = () => {
      v.open = true;
      state(task, v);
    };
    ws.onmessage = (e) => {
      const m = parse(String(e.data));
      if (m?.type === "frame") v.closed || v.send(String(e.data));
      else if (m?.type === "tabs" && Array.isArray(m.tabs))
        out(v, { type: "tabs", tabs: (m.tabs as LiveTab[]).map((t) => ({ tabId: String(t.tabId), title: String(t.title ?? ""), url: String(t.url ?? ""), active: !!t.active })) });
    };
    ws.onclose = () => {
      if (v.upstream !== ws) return;
      v.upstream = null;
      v.open = false;
      // The browser closed under the viewer: nothing to hand back or resize.
      const h = holders.get(task);
      if (h?.viewer === v) {
        clearTimeout(h.grace);
        holders.delete(task);
        stale.add(task);
        wake(task);
        broadcast(task);
      } else state(task, v);
    };
  }

  const parse = (raw: string): Record<string, unknown> | null => {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return null;
    }
  };

  /** `id` names the panel; a reconnect with the same id within the grace period keeps its control. */
  function connect(task: string, send: (m: string) => void, id: string = crypto.randomUUID()) {
    const v: Viewer = { id, send, upstream: null, open: false, attaching: false, closed: false };
    let set = viewers.get(task);
    if (!set) viewers.set(task, (set = new Set()));
    set.add(v);
    const held = holders.get(task);
    if (held?.id === id) {
      clearTimeout(held.grace);
      held.viewer = v;
    }
    void attach(task, v);

    const fail = (message: string) => out(v, { type: "error", message });

    async function receive(raw: string) {
      const r = Message.safeParse(parse(raw));
      if (!r.success) return;
      const m = r.data;
      const holding = holders.get(task)?.viewer === v;
      switch (m.type) {
        case "ack":
          v.upstream?.readyState === WebSocket.OPEN && v.upstream.send(JSON.stringify(m));
          return;
        case "input_mouse":
        case "input_keyboard":
          if (holding && v.upstream?.readyState === WebSocket.OPEN) v.upstream.send(JSON.stringify(m));
          return;
        case "check":
          return attach(task, v);
        case "control":
          if (!m.take) return holding ? release(task) : undefined;
          if (!v.open) return fail("No browser is open.");
          clearTimeout(holders.get(task)?.grace);
          holders.set(task, { id: v.id, viewer: v });
          broadcast(task);
          return o.browser.user(task, { kind: "viewport", width: m.width, height: m.height, scale: m.scale }, AbortSignal.timeout(STEP_MS)).catch((e) => fail(String(e?.message ?? e)));
        case "step": {
          // With no browser open, opening a page needs no control first; anything else does.
          const opening = m.step.kind === "open" && !v.open && !holders.has(task);
          if (!holding && !opening) return fail("Take control first.");
          if (!v.open && m.step.kind !== "open") return fail("No browser is open.");
          try {
            await o.browser.user(task, m.step, AbortSignal.timeout(STEP_MS));
          } catch (e) {
            return fail(e instanceof Error ? e.message : String(e));
          }
          if (!v.open) await attach(task, v);
          for (const w of viewers.get(task) ?? []) if (w !== v) void attach(task, w);
          return broadcast(task);
        }
      }
    }

    return {
      receive: (raw: string) => void receive(raw),
      close() {
        v.closed = true;
        // Detached first, so the stream's close is not read as the browser closing.
        const ws = v.upstream;
        v.upstream = null;
        ws?.close();
        set.delete(v);
        if (!set.size) viewers.delete(task);
        const h = holders.get(task);
        if (h?.viewer === v) {
          h.viewer = null;
          h.grace = setTimeout(() => holders.get(task) === h && !h.viewer && void release(task), o.graceMs ?? GRACE_MS);
        }
      },
    };
  }

  return {
    connect,
    /** Waits while a viewer holds the task's browser; `onWait` is called once when the wait starts. */
    async whenFree(task: string, signal: AbortSignal, onWait: () => void): Promise<void> {
      if (!holders.has(task)) return void (await releasing.get(task));
      onWait();
      await new Promise<void>((ok, fail) => {
        const done = () => {
          signal.removeEventListener("abort", stop);
          ok();
        };
        const stop = () => {
          waiters.get(task)?.delete(done);
          fail(signal.reason);
        };
        let set = waiters.get(task);
        if (!set) waiters.set(task, (set = new Set()));
        set.add(done);
        signal.addEventListener("abort", stop, { once: true });
      });
    },
    /** True when the user had control since the agent last read the page, so its references may point elsewhere. */
    stale: (task: string) => stale.has(task),
    /** The agent read or opened a page. */
    fresh: (task: string) => void stale.delete(task),
    /** A hand-over is done: whoever holds the browser lets go. */
    handBack: (task: string) => release(task),
    /** Viewers attached to the task's browser, after the task's own steps may have opened one. */
    refresh: (task: string) => {
      for (const v of viewers.get(task) ?? []) void attach(task, v);
    },
  };
}
