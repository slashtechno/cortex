// truncateEventsAfter, the events_fts leak fix, single-level undo/redo, and delta cleanup —
// see claude-plans/come-up-with-a-sunny-lynx.md for the design.
import { afterAll, beforeAll, expect, test } from "bun:test";

const { createSession, getSession, setRevertedToSeq, backfillEventCleanup } = await import("../src/db/sessions.ts");
const { appendEvent, getSnapshot, truncateEventsAfter, deleteDeltaRange } = await import("../src/db/events.ts");
const { db } = await import("../src/db/client.ts");
const { startRun } = await import("../src/run/startRun.ts");

// Regression test for a real production bug: a double-click on the retry button (or any other
// two near-simultaneous callers) could both read session.status before either set it to
// RUNNING, then both proceed into runLoop concurrently — two replies interleaved in the same
// event log, neither deleted. startRun.ts now checks the process-local isRunning() registry
// before doing anything else, synchronously with registerRun(), closing that window.
test(
  "startRun refuses a second concurrent call for the same session",
  async () => {
    const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
    appendEvent(s.id, { type: "user.message", text: "Reply with exactly: loop works" });

    // Both calls are made in the same synchronous tick — the second's isRunning() check runs
    // before the first has any chance to unregister, since nothing awaits between them.
    const results = await Promise.allSettled([startRun(s.id, { tools: [] }), startRun(s.id, { tools: [] })]);

    const rejected = results.filter((r) => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason?.message).toMatch(/already active/);

    const assistantMessages = getSnapshot(s.id).filter((e) => e.payload.type === "assistant.message");
    expect(assistantMessages).toHaveLength(1);
  },
  30_000
);

function ftsRowCount(sessionId: string): number {
  const { count } = db
    .query<{ count: number }, [string]>("SELECT COUNT(*) AS count FROM events_fts WHERE session_id = ?")
    .get(sessionId)!;
  return count;
}

test("truncateEventsAfter drops everything past the anchor, including its FTS rows", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  const anchor = appendEvent(session.id, { type: "user.message", text: "first" });
  appendEvent(session.id, { type: "assistant.message", text: "reply one" });
  appendEvent(session.id, { type: "user.message", text: "second" });

  expect(ftsRowCount(session.id)).toBe(3); // two user.message + one assistant.message

  truncateEventsAfter(session.id, anchor.seq);

  // createSession itself appends a session.status_changed event before the anchor — truncate
  // keeps everything up to and including the anchor, so that survives too.
  const remaining = getSnapshot(session.id);
  expect(remaining).toHaveLength(2);
  expect(remaining[remaining.length - 1]!.payload).toMatchObject({ type: "user.message", text: "first" });
  expect(ftsRowCount(session.id)).toBe(1);
});

test("undo hides the tail without deleting it; redo restores it", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  const anchor = appendEvent(session.id, { type: "user.message", text: "hello" });
  appendEvent(session.id, { type: "assistant.message", text: "hi there" });

  const before = getSnapshot(session.id).length; // includes createSession's own status_changed event

  setRevertedToSeq(session.id, anchor.seq);
  expect(getSession(session.id)!.revertedToSeq).toBe(anchor.seq);
  // Physically still there — undo is a pointer, not a delete.
  expect(getSnapshot(session.id)).toHaveLength(before);

  setRevertedToSeq(session.id, null);
  expect(getSession(session.id)!.revertedToSeq).toBeNull();
  expect(getSnapshot(session.id)).toHaveLength(before);
});

test("deleteDeltaRange removes only assistant.delta rows in range, leaving the message intact", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  appendEvent(session.id, { type: "user.message", text: "go" });
  const d1 = appendEvent(session.id, { type: "assistant.delta", text: "Hel" });
  const d2 = appendEvent(session.id, { type: "assistant.delta", text: "lo" });
  const message = appendEvent(session.id, { type: "assistant.message", text: "Hello" });

  deleteDeltaRange(session.id, d1.seq, d2.seq);

  const remaining = getSnapshot(session.id);
  expect(remaining.some((e) => e.payload.type === "assistant.delta")).toBe(false);
  expect(remaining.find((e) => e.seq === message.seq)?.payload).toMatchObject({ type: "assistant.message", text: "Hello" });
});

test("backfillEventCleanup removes stale deltas from non-RUNNING sessions but leaves RUNNING ones alone", async () => {
  const idle = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  appendEvent(idle.id, { type: "assistant.delta", text: "stale" });

  const running = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  db.query("UPDATE sessions SET status = 'RUNNING' WHERE id = ?").run(running.id);
  appendEvent(running.id, { type: "assistant.delta", text: "in flight" });

  backfillEventCleanup();

  expect(getSnapshot(idle.id).some((e) => e.payload.type === "assistant.delta")).toBe(false);
  expect(getSnapshot(running.id).some((e) => e.payload.type === "assistant.delta")).toBe(true);
});

// Route-level: the guard/branching logic in routes/chat.ts (anchor validation, edit-vs-retry,
// status guards, undo resolving on commit) isn't exercised by the unit tests above. startRun is
// fire-and-forget (routes return 202 before it resolves), so these assert the synchronous
// truncate/append/pointer-flip the route does itself, not the live model call it kicks off.
{
  const { default: app } = await import("../src/index.ts");
  const server = Bun.serve({ port: 0, fetch: app.fetch, idleTimeout: 0 });
  const base = `http://localhost:${server.port}`;
  const IP = "10.0.0.3";
  let cookie: string;

  beforeAll(async () => {
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
      body: JSON.stringify({ password: "testpass123" }),
    });
    const raw = login.headers.getSetCookie?.() ?? [login.headers.get("set-cookie") ?? ""];
    cookie = raw.find((c) => c.startsWith("cortex_session="))!.split(";")[0]!;
    expect(cookie).toBeTruthy();
  });

  afterAll(() => server.stop(true));

  function authedFetch(path: string, init: RequestInit = {}) {
    return fetch(`${base}${path}`, { ...init, headers: { ...init.headers, Cookie: cookie, "Content-Type": "application/json" } });
  }

  test("route: plain retry keeps the anchor and drops everything after it", async () => {
    const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
    const anchor = appendEvent(session.id, { type: "user.message", text: "first" });
    appendEvent(session.id, { type: "assistant.message", text: "reply" });

    const res = await authedFetch(`/api/sessions/${session.id}/messages/${anchor.seq}/retry`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(202);

    const remaining = getSnapshot(session.id);
    expect(remaining.some((e) => e.payload.type === "assistant.message")).toBe(false);
    expect(remaining.find((e) => e.seq === anchor.seq)).toBeDefined();
  });

  test("route: edit replaces the anchor's text and drops everything after it", async () => {
    const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
    const anchor = appendEvent(session.id, { type: "user.message", text: "typo'd text" });
    appendEvent(session.id, { type: "assistant.message", text: "reply to the typo" });

    const res = await authedFetch(`/api/sessions/${session.id}/messages/${anchor.seq}/retry`, {
      method: "POST",
      body: JSON.stringify({ text: "fixed text" }),
    });
    expect(res.status).toBe(202);

    const remaining = getSnapshot(session.id);
    const userMessages = remaining.filter((e) => e.payload.type === "user.message");
    expect(userMessages).toHaveLength(1);
    expect(userMessages[0]!.payload).toMatchObject({ text: "fixed text" });
    expect(remaining.some((e) => e.payload.type === "assistant.message")).toBe(false);
  });

  test("route: rejects a seq that isn't a user.message", async () => {
    const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
    const reply = appendEvent(session.id, { type: "assistant.message", text: "not a user message" });

    const res = await authedFetch(`/api/sessions/${session.id}/messages/${reply.seq}/retry`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  test("route: undo hides the last message without deleting it, and returns its text", async () => {
    const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
    const anchor = appendEvent(session.id, { type: "user.message", text: "undo me" });
    appendEvent(session.id, { type: "assistant.message", text: "reply" });

    const res = await authedFetch(`/api/sessions/${session.id}/undo`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { text: string; seq: number };
    expect(body.text).toBe("undo me");
    expect(body.seq).toBe(anchor.seq);

    expect(getSession(session.id)!.revertedToSeq).toBe(anchor.seq - 1);
    expect(getSnapshot(session.id).some((e) => e.payload.type === "assistant.message")).toBe(true); // still there
  });

  test("route: redo clears a pending undo; redoing with nothing pending 400s", async () => {
    const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
    appendEvent(session.id, { type: "user.message", text: "hi" });

    const nothingPending = await authedFetch(`/api/sessions/${session.id}/redo`, { method: "POST" });
    expect(nothingPending.status).toBe(400);

    await authedFetch(`/api/sessions/${session.id}/undo`, { method: "POST" });
    expect(getSession(session.id)!.revertedToSeq).not.toBeNull();

    const redoRes = await authedFetch(`/api/sessions/${session.id}/redo`, { method: "POST" });
    expect(redoRes.status).toBe(200);
    expect(getSession(session.id)!.revertedToSeq).toBeNull();
  });

  test("route: a committed retry resolves (clears) a pending undo on the same session", async () => {
    const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
    const anchor = appendEvent(session.id, { type: "user.message", text: "first draft" });
    appendEvent(session.id, { type: "assistant.message", text: "reply" });

    await authedFetch(`/api/sessions/${session.id}/undo`, { method: "POST" });
    expect(getSession(session.id)!.revertedToSeq).not.toBeNull();

    const res = await authedFetch(`/api/sessions/${session.id}/messages/${anchor.seq}/retry`, {
      method: "POST",
      body: JSON.stringify({ text: "final draft" }),
    });
    expect(res.status).toBe(202);
    expect(getSession(session.id)!.revertedToSeq).toBeNull();
  });
}
