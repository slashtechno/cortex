// Phase 1 acceptance test (see claude-plans/wise-napping-island.md): open an
// SSE connection, kill it mid-stream, reconnect with Last-Event-ID, and
// assert the reconnected stream's events exactly match a fresh snapshot —
// this is the literal test of the bug class (SSE/reload desync) the rewrite
// exists to fix. Shared DB/auth/vault fixture (see app/test/setup.ts).
import { afterAll, beforeAll, expect, test } from "bun:test";

const { default: app } = await import("../src/index.ts");
const { createSession } = await import("../src/db/sessions.ts");
const { appendEvent } = await import("../src/db/events.ts");

const server = Bun.serve({ port: 0, fetch: app.fetch });
const base = `http://localhost:${server.port}`;
const IP = "10.0.0.3";

function extractCookie(res: Response, name: string): string | undefined {
  const raw = res.headers.getSetCookie?.() ?? [res.headers.get("set-cookie") ?? ""];
  for (const c of raw) if (c.startsWith(`${name}=`)) return c.split(";")[0];
  return undefined;
}

let cookie: string;

beforeAll(async () => {
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "testpass123" }),
  });
  cookie = extractCookie(login, "cortex_session")!;
});

afterAll(() => {
  server.stop(true);
});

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
  const session = createSession({ provider: "test", model: "test" });

  // Append a few events, then start reading — connection opens after they
  // already exist, exercising the "flush what's already committed" path.
  appendEvent(session.id, { type: "user.message", text: "one" });
  appendEvent(session.id, { type: "user.message", text: "two" });
  appendEvent(session.id, { type: "user.message", text: "three" });

  const firstPass = await readSomeEvents(`${base}/api/sessions/${session.id}/stream`, 3);

  // Simulate a disconnect + more events happening while disconnected, then
  // reconnect with Last-Event-ID and confirm we pick up exactly the rest.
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
