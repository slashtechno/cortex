// The chat as the web renders it: the current ChatView, then patches of what changed. A reload and a live
// stream deliver the same value, since both come from the run store through the same derivation.
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { makePatch, type ChatView } from "@cortex/shared";
import { getSession } from "../db/sessions.ts";
import { getRuntime } from "../runtime/index.ts";
import { conversationOf } from "../sessions/service.ts";

export const KEEPALIVE_MS = 15_000;

export const viewRoutes = new Hono()
  .get("/sessions/:id/view", async (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    return c.json(await getRuntime().view(conversationOf(id)));
  })
  // Each event carries the tail of the item list that changed since the previous event on this connection.
  .get("/sessions/:id/stream", (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    const conversationId = conversationOf(id);

    return streamSSE(c, async (stream) => {
      let latest: ChatView | null = null;
      let sent: ChatView | null = null;
      let wake: (() => void) | undefined;
      const unwatch = getRuntime().watch(conversationId, (view) => {
        latest = view;
        wake?.();
      });
      stream.onAbort(() => {
        unwatch();
        wake?.();
      });
      try {
        while (!stream.closed && !stream.aborted) {
          if (latest && latest !== sent) {
            const view: ChatView = latest;
            await stream.writeSSE({ event: "view", data: JSON.stringify(makePatch(sent, view)) });
            sent = view;
            continue;
          }
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, KEEPALIVE_MS);
            wake = () => {
              clearTimeout(timer);
              resolve();
            };
          });
          if (!stream.closed && !stream.aborted && latest === sent) await stream.writeSSE({ event: "ping", data: "" });
        }
      } finally {
        unwatch();
      }
    });
  });
