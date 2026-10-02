// Reconnecting with Last-Event-ID replays exactly what a fresh snapshot shows: no duplicates, no gaps.
import { afterAll, expect, test } from "bun:test";
import { startAuthedServer } from "../helpers/routeServer.ts";
import { makeSession } from "../helpers/fixtures.ts";

const { appendEvent } = await import("../../src/db/events.ts");

const ctx = await startAuthedServer();
const { base, cookie } = ctx;
afterAll(() => ctx.stop());

async function readSomeEvents(url: string, count: number, extraHeaders: Record<string, string> = {}) {
  const res = await fetch(url, { headers: { Accept: "text/event-stream", Cookie: cookie, ...extraHeaders } });
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const ids: number[] = [];
  while (ids.length < count) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n\n");
    buf = lines.pop() ?? "";
    for (const chunk of lines) {
      const idLine = chunk.split("\n").find((l) => l.startsWith("id:"));
      if (idLine) ids.push(Number(idLine.slice(3).trim()));
    }
  }
  reader.cancel();
  return ids;
}

test("reconnect with Last-Event-ID replays exactly what a fresh snapshot would show, no dupes, no gaps", async () => {
  const session = makeSession();

  // Events committed before the connection opens exercise the flush path.
  appendEvent(session.id, { type: "user.message", text: "one" });
  appendEvent(session.id, { type: "user.message", text: "two" });
  appendEvent(session.id, { type: "user.message", text: "three" });

  const firstPass = await readSomeEvents(`${base}/api/sessions/${session.id}/stream`, 3);

  appendEvent(session.id, { type: "user.message", text: "four" });
  appendEvent(session.id, { type: "user.message", text: "five" });

  const lastSeen = firstPass[firstPass.length - 1];
  const reconnected = await readSomeEvents(`${base}/api/sessions/${session.id}/stream`, 2, {
    "Last-Event-ID": String(lastSeen),
  });

  const snapshotRes = await fetch(`${base}/api/sessions/${session.id}`, { headers: { Cookie: cookie } });
  const { events: snapshot } = (await snapshotRes.json()) as { events: { seq: number }[] };
  const snapshotIds = snapshot.map((e) => e.seq);

  const combined = [...firstPass, ...reconnected];
  expect(new Set(combined).size).toBe(combined.length); // no dupes across reconnect
  expect(combined).toEqual(snapshotIds); // live-reconnected sequence matches a fresh snapshot
});
