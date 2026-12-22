// The connection to Cortex: dialled from here, kept through sleep and restarts, and trusted only once Cortex shows it holds the pairing's key.
import { LINK_MAX_BYTES, LINK_PATH, LINK_PING_MS, LINK_VERSION, linkProof, linkSecret, type LinkFromCore, type LinkFromProgram } from "@cortex/shared";
import { local, type LinkStatus, type Pairing } from "./state.ts";

const MAX_WAIT_MS = 30_000;
const PAIR_MS = 15_000;

const address = (url: string) => `${url.replace(/^http/, "ws")}${LINK_PATH}`;

/** Swaps a one-time code for a key. */
export function pair(url: string, code: string, label: string): Promise<Pairing> {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(address(url));
    const late = setTimeout(() => ws.close(), PAIR_MS);
    ws.onopen = () => ws.send(JSON.stringify({ type: "pair", version: LINK_VERSION, code, label } satisfies LinkFromProgram));
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as LinkFromCore;
      if (m.type === "paired") ok({ url, connection: m.connection, key: m.key });
      else if (m.type === "refused") fail(new Error(m.why === "outdated" ? "This extension does not match your Cortex. Download it again." : "This code has expired. Press Start again in Cortex."));
    };
    ws.onclose = () => (clearTimeout(late), fail(new Error("Cortex did not answer. Check that its page still loads.")));
  });
}

export function createLink(o: { handle: (body: unknown) => Promise<unknown>; ready: () => void; changed: () => void }) {
  // New each time the worker starts, so Cortex knows what the last one held is gone.
  const boot = linkSecret();
  let ws: WebSocket | null = null;
  let status: LinkStatus = "offline";
  let heard = 0;
  let tries = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const set = (s: LinkStatus) => {
    if (s === status) return;
    status = s;
    o.changed();
  };
  const send = (m: LinkFromProgram) => {
    let text = JSON.stringify(m);
    // Four bytes at most for each character, so the size need not be measured until it could matter.
    if (text.length * 4 > LINK_MAX_BYTES && new Blob([text]).size > LINK_MAX_BYTES) {
      if (m.type !== "reply") return;
      text = JSON.stringify({ type: "reply", id: m.id, error: "This page is too large to read." } satisfies LinkFromProgram);
    }
    if (ws?.readyState === WebSocket.OPEN) ws.send(text);
  };

  async function connect() {
    clearTimeout(retry);
    if (ws || status === "unknown") return;
    const { pairing } = await local.get();
    if (!pairing || ws) return;
    const s = new WebSocket(address(pairing.url));
    ws = s;
    heard = Date.now();
    const nonce = linkSecret();
    let proved = false;
    s.onopen = () => send({ type: "hello", version: LINK_VERSION, connection: pairing.connection, nonce, boot });
    s.onmessage = (e) => {
      heard = Date.now();
      void receive(JSON.parse(String(e.data)) as LinkFromCore).catch(() => s.close());
    };
    s.onclose = () => {
      if (ws !== s) return;
      ws = null;
      if (status === "online") set("offline");
      retry = setTimeout(connect, Math.min(MAX_WAIT_MS, 1000 * 2 ** tries++) * (0.5 + Math.random() / 2));
    };

    async function receive(m: LinkFromCore) {
      if (m.type === "refused") return set(m.why === "unknown" ? "unknown" : m.why === "outdated" ? "outdated" : "offline");
      if (m.type === "challenge") {
        const nonces = { connection: pairing!.connection, core: m.nonce, program: nonce };
        if (m.proof !== (await linkProof(pairing!.key, "core", nonces))) return s.close();
        proved = true;
        return void send({ type: "proof", proof: await linkProof(pairing!.key, "program", nonces) });
      }
      // Whatever answers at the address is not obeyed until it has shown it is Cortex.
      if (!proved) return s.close();
      if (m.type === "ready") return ((tries = 0), set("online"), o.ready());
      if (m.type === "ping") return void send({ type: "pong" });
      if (m.type === "request")
        o.handle(m.body).then(
          (result) => send({ type: "reply", id: m.id, result: result ?? null }),
          (err) => send({ type: "reply", id: m.id, error: err instanceof Error ? err.message : String(err) }),
        );
    }
  }

  // After sleep the socket may look open though the other end is gone.
  setInterval(() => ws && Date.now() - heard > 2 * LINK_PING_MS && drop(), LINK_PING_MS);
  function drop() {
    const s = ws;
    ws = null;
    s?.close();
    set("offline");
    void connect();
  }

  return {
    connect,
    status: () => status,
    event: (body: unknown) => void send({ type: "event", body }),
    /** After pairing again or forgetting the pairing. */
    restart() {
      status = "offline";
      tries = 0;
      drop();
      o.changed();
    },
  };
}
