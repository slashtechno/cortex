// The link: the connection a program on one of the user's devices keeps to core. It arrives with the user's sign-in, so it is only told apart here, not checked.
import { LINK_PING_MS, LINK_VERSION, MAX_CONNECTION_NAME, type LinkFromCore, type LinkRefusal, type LinkState } from "@cortex/shared";
import { z } from "zod";
import { LinkLost, type Link as Port } from "../ports/link.ts";

const REQUEST_MS = 30_000;

const text = z.string().min(1).max(200);
const Hello = z.intersection(
  z.object({ type: z.literal("hello"), version: z.number(), boot: text }),
  z.union([z.object({ connection: text }), z.object({ name: z.string().trim().min(1).max(MAX_CONNECTION_NAME), label: text })]),
);
const Message = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pong") }),
  z.object({ type: z.literal("reply"), id: z.number(), result: z.unknown().optional(), error: z.string().optional() }),
  z.object({ type: z.literal("event"), body: z.unknown() }),
]);

const json = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

type Waiting = { ok: (v: unknown) => void; fail: (e: Error) => void };
type Live = { send: (m: LinkFromCore) => void; close: () => void; boot: string; heard: boolean; waiting: Map<number, Waiting>; ping: ReturnType<typeof setInterval> };
type Socket = { send: (text: string) => void; close: () => void };

export type Link = ReturnType<typeof createLink>;

/** `known`: whether the user still has this connection. `added`: saves a new one and returns its id. */
export function createLink(o: { known: (connection: string) => boolean; added: (name: string, label: string) => string; changed: (connection: string) => void; pingMs?: number }) {
  const live = new Map<string, Live>();
  const boots = new Map<string, string>();
  const outdated = new Set<string>();
  const waiters = new Map<string, Set<Waiting>>();
  const events = new Set<(connection: string, body: unknown) => void>();
  const readies = new Set<(connection: string, fresh: boolean) => void>();
  let next = 0;

  function drop(connection: string, l: Live) {
    clearInterval(l.ping);
    if (live.get(connection) === l) live.delete(connection);
    for (const w of l.waiting.values()) w.fail(new LinkLost("The connection dropped during this step, so it may or may not have happened."));
    l.waiting.clear();
    l.close();
    o.changed(connection);
  }

  function ready(connection: string, boot: string, s: Socket, signedIn: () => boolean): Live {
    const old = live.get(connection);
    if (old) drop(connection, old);
    const send = (m: LinkFromCore) => s.send(JSON.stringify(m));
    const l: Live = {
      send,
      close: s.close,
      boot,
      heard: true,
      waiting: new Map(),
      ping: setInterval(() => (l.heard && signedIn() ? ((l.heard = false), send({ type: "ping" })) : drop(connection, l)), o.pingMs ?? LINK_PING_MS),
    };
    live.set(connection, l);
    outdated.delete(connection);
    send({ type: "ready", connection });
    const fresh = boots.get(connection) !== boot;
    boots.set(connection, boot);
    for (const fn of readies) fn(connection, fresh);
    for (const w of waiters.get(connection) ?? []) w.ok(undefined);
    waiters.delete(connection);
    o.changed(connection);
    return l;
  }

  const port: Port = {
    online: (c) => live.has(c),
    whenOnline(connection, signal) {
      if (live.has(connection)) return Promise.resolve();
      return new Promise<void>((ok, fail) => {
        let set = waiters.get(connection);
        if (!set) waiters.set(connection, (set = new Set()));
        const stop = () => (set.delete(w), fail(signal.reason));
        const w: Waiting = { ok: () => (signal.removeEventListener("abort", stop), ok()), fail: (e) => (signal.removeEventListener("abort", stop), fail(e)) };
        set.add(w);
        if (signal.aborted) return stop();
        signal.addEventListener("abort", stop, { once: true });
      });
    },
    request<T>(connection: string, body: unknown, signal?: AbortSignal) {
      const l = live.get(connection);
      if (!l) return Promise.reject<T>(new LinkLost("The connection is offline."));
      const id = ++next;
      const limit = AbortSignal.any([AbortSignal.timeout(REQUEST_MS), ...(signal ? [signal] : [])]);
      return new Promise<T>((ok, fail) => {
        const stop = () => (l.waiting.delete(id), fail(signal?.aborted ? signal.reason : new Error("It did not answer in time.")));
        const end = () => (l.waiting.delete(id), limit.removeEventListener("abort", stop));
        l.waiting.set(id, { ok: (v) => (end(), ok(v as T)), fail: (e) => (end(), fail(e)) });
        if (limit.aborted) return stop();
        limit.addEventListener("abort", stop, { once: true });
        l.send({ type: "request", id, body });
      });
    },
    onEvent: (fn) => void events.add(fn),
    onReady: (fn) => void readies.add(fn),
  };

  return {
    ...port,

    state: (connection: string): Pick<LinkState, "online" | "outdated"> => ({ online: live.has(connection), outdated: outdated.has(connection) }),

    /** Core shuts down: every socket closes, and its programs dial again. */
    stop() {
      for (const [connection, l] of [...live]) drop(connection, l);
    },

    /** The connection was removed: its socket closes and nothing waits on it. */
    forget(connection: string) {
      const l = live.get(connection);
      if (l) drop(connection, l);
      for (const w of waiters.get(connection) ?? []) w.fail(new Error("The connection was removed."));
      waiters.delete(connection);
      boots.delete(connection);
      outdated.delete(connection);
    },

    /** A socket the user's own sign-in opened; it ends soon after `signedIn` turns false. */
    accept(s: Socket, signedIn: () => boolean) {
      let l: Live | null = null;
      let connection = "";
      const refuse = (why: LinkRefusal) => (s.send(JSON.stringify({ type: "refused", why } satisfies LinkFromCore)), s.close());

      function greet(raw: string) {
        const r = Hello.safeParse(json(raw));
        if (!r.success) return refuse("refused");
        const m = r.data;
        if ("connection" in m && !o.known(m.connection)) return refuse("unknown");
        if (m.version !== LINK_VERSION) {
          if ("connection" in m && !outdated.has(m.connection)) outdated.add(m.connection), o.changed(m.connection);
          return refuse("outdated");
        }
        // One that lost the connection before it heard its id asks again as new.
        const lost = [...boots].find(([c, boot]) => boot === m.boot && o.known(c))?.[0];
        connection = "connection" in m ? m.connection : (lost ?? o.added(m.name, m.label));
        l = ready(connection, m.boot, s, signedIn);
      }

      return {
        receive(raw: string) {
          if (!l) return greet(raw);
          const r = Message.safeParse(json(raw));
          if (!r.success) return;
          l.heard = true;
          const m = r.data;
          if (m.type === "event") for (const fn of events) fn(connection, m.body);
          if (m.type === "reply") m.error === undefined ? l.waiting.get(m.id)?.ok(m.result) : l.waiting.get(m.id)?.fail(new Error(m.error));
        },
        closed() {
          if (l && live.get(connection) === l) drop(connection, l);
        },
      };
    },
  };
}
