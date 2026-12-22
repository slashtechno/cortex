// Runs in an open Cortex tab, where the connection carries the user's sign-in, and passes messages between Cortex and the worker.
import { LINK_PATH, LINK_PING_MS } from "@cortex/shared";
import { LINK_PORT, type FromPage, type ToPage } from "./state.ts";

const MAX_WAIT_MS = 30_000;

let stopped = false;
// The id goes when the extension is reloaded or removed, and this script stays behind.
const useful = () => !stopped && !!chrome.runtime?.id;

/** One connection, until either end closes it. Resolves with whether Cortex accepted it. */
const connection = () =>
  new Promise<boolean>((done) => {
    const port = chrome.runtime.connect({ name: LINK_PORT });
    const ws = new WebSocket(`${location.origin.replace(/^http/, "ws")}${LINK_PATH}`);
    const tell = (m: FromPage) => port.postMessage(m);
    let accepted = false;
    let over = false;
    let heard = Date.now();
    // After sleep the socket may look open though the other end is gone.
    const watch = setInterval(() => Date.now() - heard > 2 * LINK_PING_MS && end(), LINK_PING_MS);
    function end() {
      if (over) return;
      over = true;
      clearInterval(watch);
      ws.close();
      port.disconnect();
      done(accepted);
    }
    ws.onopen = () => tell({ type: "open" });
    ws.onmessage = (e) => {
      if (over) return;
      heard = Date.now();
      const m = JSON.parse(String(e.data)) as FromPage;
      accepted ||= m.type === "ready";
      tell(m);
    };
    ws.onclose = end;
    port.onMessage.addListener((m: ToPage) => {
      if (m.type !== "stop") return ws.send(JSON.stringify(m));
      stopped = true;
      end();
    });
    port.onDisconnect.addListener(end);
  });

// One tab connects at a time; when it closes, the browser hands the lock to the next. Chrome also does not freeze a tab that holds one.
void navigator.locks.request("cortex-link", async () => {
  for (let tries = 0; useful(); ) {
    tries = (await connection()) ? 0 : tries + 1;
    if (useful()) await new Promise((ok) => setTimeout(ok, Math.min(MAX_WAIT_MS, 1000 * 2 ** tries)));
  }
});
