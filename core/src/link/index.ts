// The link: pairs a program on one of the user's devices with a one-time code, then keeps its connection. Its key opens this socket and nothing else.
import { timingSafeEqual } from "node:crypto";
import { LINK_PING_MS, LINK_VERSION, linkProof, linkSecret, type LinkFromCore, type LinkRefusal, type LinkState, type Pairing } from "@cortex/shared";
import { z } from "zod";
import { LinkLost, type Link as Port } from "../ports/link.ts";

const CODE_MS = 5 * 60_000;
// A socket that has not proved itself by then is closed, so strangers cannot hold connections open.
const PROVE_MS = 10_000;
const REQUEST_MS = 30_000;

const text = z.string().min(1).max(200);
const Hello = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pair"), version: z.number(), code: text, label: text }),
  z.object({ type: z.literal("hello"), version: z.number(), connection: text, nonce: text, boot: text }),
]);
const Proof = z.object({ type: z.literal("proof"), proof: text });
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
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

type Waiting = { ok: (v: unknown) => void; fail: (e: Error) => void };
type Live = { send: (m: LinkFromCore) => void; close: () => void; boot: string; heard: boolean; waiting: Map<number, Waiting>; ping: ReturnType<typeof setInterval> };
type Socket = { send: (text: string) => void; close: () => void };

export type Link = ReturnType<typeof createLink>;

/** `keyOf`: a pairing's key, null once it is removed. `paired`: saves a new pairing and returns its id. */
export function createLink(o: {
  keyOf: (connection: string) => string | null;
  paired: (name: string, label: string, key: string) => string;
  changed: (connection: string) => void;
  now?: () => number;
  pingMs?: number;
}) {
  const now = o.now ?? Date.now;
  const codes = new Map<string, { name: string; expiresAt: number }>();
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

  function ready(connection: string, boot: string, s: Socket): Live {
    const old = live.get(connection);
    if (old) drop(connection, old);
    const send = (m: LinkFromCore) => s.send(JSON.stringify(m));
    const l: Live = {
      send,
      close: s.close,
      boot,
      heard: true,
      waiting: new Map(),
      ping: setInterval(() => (l.heard ? ((l.heard = false), send({ type: "ping" })) : drop(connection, l)), o.pingMs ?? LINK_PING_MS),
    };
    live.set(connection, l);
    outdated.delete(connection);
    send({ type: "ready" });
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
        limit.addEventListener("abort", stop, { once: true });
        l.send({ type: "request", id, body });
      });
    },
    onEvent: (fn) => (events.add(fn), () => void events.delete(fn)),
    onReady: (fn) => (readies.add(fn), () => void readies.delete(fn)),
  };

  return {
    ...port,

    /** Lets one program pair as `name` within a few minutes. The code is long, since a program reads it from the page and nobody types it. */
    startPairing(name: string): Pairing {
      for (const [c, p] of codes) if (p.expiresAt <= now()) codes.delete(c);
      const code = linkSecret();
      const expiresAt = now() + CODE_MS;
      codes.set(code, { name, expiresAt });
      return { code, expiresAt };
    },

    state: (connection: string): Pick<LinkState, "online" | "outdated"> => ({ online: live.has(connection), outdated: outdated.has(connection) }),

    /** The pairing is gone: its socket closes and nothing waits on it. */
    forget(connection: string) {
      const l = live.get(connection);
      if (l) drop(connection, l);
      for (const w of waiters.get(connection) ?? []) w.fail(new Error("The connection was removed."));
      waiters.delete(connection);
      boots.delete(connection);
      outdated.delete(connection);
    },

    /** A socket from outside: nothing it says is acted on until it proves it holds a key. */
    accept(s: Socket) {
      let l: Live | null = null;
      let connection = "";
      let expected: { proof: string; boot: string } | null = null;
      let greeted = false;
      const send = (m: LinkFromCore) => s.send(JSON.stringify(m));
      const refuse = (why: LinkRefusal) => (send({ type: "refused", why }), s.close());
      const late = setTimeout(() => l || s.close(), PROVE_MS);

      async function greet(raw: string) {
        const r = Hello.safeParse(json(raw));
        if (!r.success) return refuse("refused");
        const m = r.data;
        if (m.version !== LINK_VERSION) {
          if (m.type === "hello" && o.keyOf(m.connection)) outdated.add(m.connection), o.changed(m.connection);
          return refuse("outdated");
        }
        if (m.type === "pair") {
          const p = codes.get(m.code);
          codes.delete(m.code);
          if (!p || p.expiresAt <= now()) return refuse("expired");
          const key = linkSecret();
          send({ type: "paired", connection: o.paired(p.name, m.label, key), key });
          return s.close();
        }
        const key = o.keyOf(m.connection);
        if (!key) return refuse("unknown");
        connection = m.connection;
        const nonces = { connection, core: linkSecret(), program: m.nonce };
        expected = { proof: await linkProof(key, "program", nonces), boot: m.boot };
        send({ type: "challenge", nonce: nonces.core, proof: await linkProof(key, "core", nonces) });
      }

      function receive(raw: string) {
        if (l) {
          const r = Message.safeParse(json(raw));
          if (!r.success) return;
          l.heard = true;
          const m = r.data;
          if (m.type === "event") for (const fn of events) fn(connection, m.body);
          if (m.type === "reply") m.error === undefined ? l.waiting.get(m.id)?.ok(m.result) : l.waiting.get(m.id)?.fail(new Error(m.error));
          return;
        }
        if (!greeted) return ((greeted = true), void greet(raw).catch(() => s.close()));
        const p = Proof.safeParse(json(raw));
        // The key is read again: the pairing may have been removed since the challenge.
        if (!expected || !p.success || !same(p.data.proof, expected.proof) || !o.keyOf(connection)) return refuse("refused");
        clearTimeout(late);
        l = ready(connection, expected.boot, s);
      }

      return {
        receive,
        closed() {
          clearTimeout(late);
          if (l && live.get(connection) === l) drop(connection, l);
        },
      };
    },
  };
}
