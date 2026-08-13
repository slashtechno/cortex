import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { getSession } from "../db/sessions.ts";
import { getSnapshot, tailEvents, latestSeq } from "../db/events.ts";

export const sseRoutes = new Hono();

// Snapshot endpoint — used by the client's reconcile-on-reconnect sequence:
// subscribe to the live stream first (buffered, not rendered), THEN fetch
// this snapshot, THEN replay buffered live events with seq > watermark,
// deduped by seq. That ordering (not this endpoint alone) is what closes the
// race between "snapshot taken" and "live subscription established."
sseRoutes.get("/sessions/:id", (c) => {
  const id = c.req.param("id");
  const session = getSession(id);
  if (!session) return c.notFound();
  return c.json({ session, events: getSnapshot(id) });
});

// Dumb tail of the events table with a resumable cursor. `Last-Event-ID`
// carries the per-session `seq` (not a global rowid) — a reconnect just
// resumes the tail from where it left off, honored via the header AND a
// `?since=` query param fallback for the initial connection.
sseRoutes.get("/sessions/:id/stream", (c) => {
  const id = c.req.param("id");
  const lastEventId = c.req.header("Last-Event-ID");
  const sinceParam = c.req.query("since");
  const since = lastEventId ? Number(lastEventId) : sinceParam ? Number(sinceParam) : 0;

  return streamSSE(c, async (stream) => {
    let cursor = since;

    // Flush anything already committed since `cursor` immediately, so a
    // reconnect doesn't wait for the next new event to catch up.
    for (const event of tailEvents(id, cursor)) {
      await stream.writeSSE({
        id: String(event.seq),
        event: event.payload.type,
        data: JSON.stringify(event),
      });
      cursor = event.seq;
    }

    // Poll for new events. (A future pass can replace this with an in-process
    // pub/sub so appendEvent() pushes directly instead of polling — fine for
    // now, correctness doesn't depend on it.)
    while (!stream.closed) {
      const latest = latestSeq(id);
      if (latest > cursor) {
        for (const event of tailEvents(id, cursor)) {
          await stream.writeSSE({
            id: String(event.seq),
            event: event.payload.type,
            data: JSON.stringify(event),
          });
          cursor = event.seq;
        }
      }
      await stream.sleep(300);
    }
  });
});
