import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { getSession } from "../db/sessions.ts";
import { getSnapshot, tailEvents, latestSeq } from "../db/events.ts";

// Chained (not `x.get(...)` statements) — Hono's RPC client only infers
// types for routes registered in one continuous expression like this.
export const sseRoutes = new Hono()
  // Used by the client's reconcile-on-reconnect sequence: subscribe to the live stream first
  // (buffered), THEN fetch this snapshot, THEN replay buffered events with seq > watermark,
  // deduped by seq — that ordering closes the race between snapshot and live subscription.
  .get("/sessions/:id", (c) => {
    const id = c.req.param("id");
    const session = getSession(id);
    if (!session) return c.notFound();
    const events = getSnapshot(id).filter((e) => session.revertedToSeq === null || e.seq <= session.revertedToSeq);
    return c.json({ session, events });
  })
  // Tail of the events table with a resumable cursor. `Last-Event-ID` carries the per-session
  // `seq` — a reconnect resumes the tail from where it left off.
  .get("/sessions/:id/stream", (c) => {
  const id = c.req.param("id");
  const lastEventId = c.req.header("Last-Event-ID");
  const sinceParam = c.req.query("since");
  const since = lastEventId ? Number(lastEventId) : sinceParam ? Number(sinceParam) : 0;

  // Caps a tail at the session's current revertedToSeq, if a single-level undo (routes/chat.ts's
  // /undo) is pending — re-read each time rather than once, since a redo/retry can resolve it
  // mid-connection and the stream must reflect that as promptly as a poll cycle allows, same as
  // a plain reload would.
  const capToRevert = (events: ReturnType<typeof tailEvents>) => {
    const revertedToSeq = getSession(id)?.revertedToSeq ?? null;
    return revertedToSeq === null ? events : events.filter((e) => e.seq <= revertedToSeq);
  };

  return streamSSE(c, async (stream) => {
    let cursor = since;

    // Flush anything already committed since `cursor` immediately, so a
    // reconnect doesn't wait for the next new event to catch up.
    for (const event of capToRevert(tailEvents(id, cursor))) {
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
        for (const event of capToRevert(tailEvents(id, cursor))) {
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
