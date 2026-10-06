import { afterAll, expect, test } from "bun:test";

const { startAuthedServer } = await import("../helpers/routeServer.ts");
const { createSession } = await import("../../src/db/sessions.ts");
const { appendEvent } = await import("../../src/db/events.ts");
const { keepAliveDue, KEEPALIVE_MS } = await import("../../src/routes/sse.ts");

const ctx = await startAuthedServer();
afterAll(() => ctx.stop());

async function firstChunk(path: string, headers: Record<string, string> = {}) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 1500);
  try {
    const res = await ctx.api(path, { headers, signal: abort.signal });
    if (!res.ok) return { status: res.status, text: "" };
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    return { status: res.status, text: new TextDecoder().decode(value) };
  } catch {
    return { status: 0, text: "" };
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

test("the stream of an unknown session is 404", async () => {
  expect((await firstChunk("/sessions/does-not-exist/stream")).status).toBe(404);
});

test("a malformed Last-Event-ID replays from the start", async () => {
  const s = createSession({ provider: "p", model: "m" });
  appendEvent(s.id, { type: "user.message", text: "hello stream" });
  const { text } = await firstChunk(`/sessions/${s.id}/stream`, { "Last-Event-ID": "not-a-number" });
  expect(text).toContain("hello stream");
});

test("a keep-alive is due only after a full quiet interval", () => {
  expect(keepAliveDue(1_000, 1_000 + KEEPALIVE_MS - 1)).toBe(false);
  expect(keepAliveDue(1_000, 1_000 + KEEPALIVE_MS)).toBe(true);
});
