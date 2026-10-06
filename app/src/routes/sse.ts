import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { getSession } from "../db/sessions.ts";
import { getSnapshot, tailEvents, latestSeq } from "../db/events.ts";

// A comment frame every KEEPALIVE_MS of silence lets the client tell an idle session from a dead connection.
export const KEEPALIVE_MS = 15_000;
export const keepAliveDue = (lastWriteAt: number, now: number) => now - lastWriteAt >= KEEPALIVE_MS;

function parseCursor(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

export const sseRoutes = new Hono()
  // Reconcile-on-reconnect: the client subscribes to the live stream first (buffered), then
  // fetches this snapshot, then replays buffered events with seq above the snapshot's watermark.
  .get("/sessions/:id", (c) => {
    const id = c.req.param("id");
    const session = getSession(id);
    if (!session) return c.notFound();
    return c.json({ session, events: getSnapshot(id) });
  })
  // `Last-Event-ID` (or `?since=`) carries the per-session seq to resume from. Polls the events table.
  .get("/sessions/:id/stream", (c) => {
    const id = c.req.param("id");
    if (!getSession(id)) return c.notFound();
    let cursor = parseCursor(c.req.header("Last-Event-ID") || c.req.query("since"));

    return streamSSE(c, async (stream) => {
      let lastWriteAt = Date.now();
      while (!stream.closed) {
        if (latestSeq(id) > cursor) {
          for (const event of tailEvents(id, cursor)) {
            await stream.writeSSE({
              id: String(event.seq),
              event: event.payload.type,
              data: JSON.stringify(event),
            });
            cursor = event.seq;
            lastWriteAt = Date.now();
          }
        } else if (keepAliveDue(lastWriteAt, Date.now())) {
          await stream.write(": keep-alive\n\n");
          lastWriteAt = Date.now();
        }
        await stream.sleep(300);
      }
    });
  });
