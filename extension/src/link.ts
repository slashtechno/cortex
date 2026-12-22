// The worker's end of the connection to Cortex, which an open Cortex tab carries (page.ts).
import { LINK_MAX_BYTES, LINK_VERSION, type LinkFromCore } from "@cortex/shared";
import { LINK_PORT, type Cortex, type FromPage, type LinkStatus, type ToPage } from "./state.ts";

/** `cortex`: the one to work for. `accepted` and `removed`: Cortex gave this browser its id, or no longer knows it. */
export function createLink(o: {
  cortex: () => Promise<Cortex | undefined>;
  label: () => string;
  handle: (body: unknown) => Promise<unknown>;
  accepted: (connection: string) => Promise<void>;
  removed: () => void;
  changed: () => void;
}) {
  // New each time the worker starts, so Cortex knows what the last one held is gone.
  const boot = crypto.randomUUID();
  let port: chrome.runtime.Port | null = null;
  let status: LinkStatus = "offline";

  const set = (s: LinkStatus) => {
    if (s === status) return;
    status = s;
    o.changed();
  };
  const send = (p: chrome.runtime.Port | null, m: ToPage) => {
    // A tab that closed since is no error: Cortex learns that the step was cut off.
    if (!p || p !== port) return;
    // Four bytes at most for each character, so the size need not be measured until it could matter.
    if (m.type === "reply") {
      const text = JSON.stringify(m);
      if (text.length * 4 > LINK_MAX_BYTES && new Blob([text]).size > LINK_MAX_BYTES) return p.postMessage({ type: "reply", id: m.id, error: "This page is too large to read." } satisfies ToPage);
    }
    p.postMessage(m);
  };

  async function receive(p: chrome.runtime.Port, c: Cortex, m: FromPage | LinkFromCore) {
    if (p !== port) return;
    switch (m.type) {
      case "open":
        return send(p, { type: "hello", version: LINK_VERSION, boot, ...(c.connection ? { connection: c.connection } : { name: c.name, label: o.label() }) });
      case "ready":
        await o.accepted(m.connection);
        // The tab may have closed meanwhile.
        return p === port ? set("online") : undefined;
      case "refused":
        return m.why === "unknown" ? o.removed() : set(m.why === "outdated" ? "outdated" : "offline");
      case "ping":
        return send(p, { type: "pong" });
      case "request":
        return o.handle(m.body).then(
          (result) => send(p, { type: "reply", id: m.id, result: result ?? null }),
          (e) => send(p, { type: "reply", id: m.id, error: e instanceof Error ? e.message : String(e) }),
        );
    }
  }

  chrome.runtime.onConnect.addListener((p) => {
    if (p.name !== LINK_PORT) return;
    let gone = false;
    // Checked before the tab takes the connection or anything it says is read: it may be of a Cortex this browser has since left.
    const taken = o.cortex().then((c) => {
      if (gone) return null;
      if (!c || p.sender?.origin !== c.url) return (p.postMessage({ type: "stop" } satisfies ToPage), null);
      port?.disconnect();
      port = p;
      // Chrome may otherwise unload the tab to save memory.
      if (p.sender.tab?.id !== undefined) void chrome.tabs.update(p.sender.tab.id, { autoDiscardable: false }).catch(() => {});
      return c;
    });
    p.onMessage.addListener((m: FromPage) => void taken.then((c) => c && receive(p, c, m)));
    p.onDisconnect.addListener(() => {
      gone = true;
      if (port !== p) return;
      port = null;
      if (status === "online") set("offline");
    });
  });

  return {
    status: () => status,
    event: (body: unknown) => send(port, { type: "event", body }),
    stop() {
      send(port, { type: "stop" });
      port = null;
      set("offline");
    },
  };
}
