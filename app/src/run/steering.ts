import { tailEvents } from "../db/events.ts";

// Steering: a message sent mid-run is a `user.message` event appended to the
// session's event log mid-run, picked up here at the next step boundary — no
// separate queue file (replaces the old steering.py in-memory pop-queue with
// a durable, replayable read of the same event log).
export function pickUpSteering(sessionId: string, sinceSeq: number): { texts: string[]; newWatermark: number } {
  const events = tailEvents(sessionId, sinceSeq).filter((e) => e.payload.type === "user.message");
  if (events.length === 0) return { texts: [], newWatermark: sinceSeq };
  return {
    texts: events.map((e) => (e.payload as { text: string }).text),
    newWatermark: events[events.length - 1]!.seq,
  };
}
