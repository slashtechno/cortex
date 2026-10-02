// truncateEventsAfter, the events_fts leak fix, and delta cleanup — see claude-plans/
// come-up-with-a-sunny-lynx.md for the design. Soft undo/redo (a reverted_to_seq column) was
// tried and then deliberately removed in favor of this simpler, purely destructive truncate —
// same primitive whether you're editing the last message or one from ten turns ago.
import { afterAll, beforeAll, expect, test } from "bun:test";

const { createSession, backfillEventCleanup } = await import("../src/db/sessions.ts");
const { appendEvent, getSnapshot, truncateEventsAfter, deleteDeltaRange } = await import("../src/db/events.ts");
const { db } = await import("../src/db/client.ts");
const { startRun } = await import("../src/run/startRun.ts");
const { writeSessionFile, resolveInSessionDir } = await import("../src/sessionData/store.ts");
const { stat } = await import("node:fs/promises");

test("truncateEventsAfter deletes attachment files that were only referenced by the discarded tail", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  const anchor = appendEvent(session.id, { type: "user.message", text: "first" });
  await writeSessionFile(session.id, "uploads/doomed.txt", "will be orphaned");
  appendEvent(session.id, {
    type: "user.message",
    text: "second, with an attachment",
    attachments: [{ filename: "doomed.txt", relPath: "uploads/doomed.txt", kind: "text", size: 17 }],
  });

  await truncateEventsAfter(session.id, anchor.seq);

  await expect(stat(resolveInSessionDir(session.id, "uploads/doomed.txt"))).rejects.toThrow();
});

test("truncateEventsAfter's keepRelPaths preserves a file the caller is about to re-reference", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  const anchor = appendEvent(session.id, { type: "user.message", text: "first" });
  await writeSessionFile(session.id, "uploads/keepme.txt", "should survive");
  appendEvent(session.id, {
    type: "user.message",
    text: "with an attachment, later edited",
    attachments: [{ filename: "keepme.txt", relPath: "uploads/keepme.txt", kind: "text", size: 15 }],
  });

  // Simulates the edit route's own call shape: truncate through the anchor itself, but tell it
  // to spare the file the new (not-yet-appended) message will still point at.
  await truncateEventsAfter(session.id, anchor.seq - 1, { keepRelPaths: ["uploads/keepme.txt"] });

  await expect(stat(resolveInSessionDir(session.id, "uploads/keepme.txt"))).resolves.toBeDefined();
});

// Regression test for a real production bug: a double-click on the retry button (or any other
// two near-simultaneous callers) could both read session.status before either set it to
// RUNNING, then both proceed into runLoop concurrently — two replies interleaved in the same
// event log, neither deleted. startRun.ts now checks the process-local isRunning() registry
// before doing anything else, synchronously with registerRun(), closing that window.
test(
  "startRun refuses a second concurrent call for the same session",
  async () => {
    const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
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

test("truncateEventsAfter drops everything past the anchor, including its FTS rows", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  const anchor = appendEvent(session.id, { type: "user.message", text: "first" });
  appendEvent(session.id, { type: "assistant.message", text: "reply one" });
  appendEvent(session.id, { type: "user.message", text: "second" });

  expect(ftsRowCount(session.id)).toBe(3); // two user.message + one assistant.message

  await truncateEventsAfter(session.id, anchor.seq);

  // createSession itself appends a session.status_changed event before the anchor — truncate
  // keeps everything up to and including the anchor, so that survives too.
  const remaining = getSnapshot(session.id);
  expect(remaining).toHaveLength(2);
  expect(remaining[remaining.length - 1]!.payload).toMatchObject({ type: "user.message", text: "first" });
  expect(ftsRowCount(session.id)).toBe(1);
});

test("deleteDeltaRange removes only assistant.delta rows in range, leaving the message intact", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  appendEvent(session.id, { type: "user.message", text: "go" });
  const d1 = appendEvent(session.id, { type: "assistant.delta", ephemeral: true, text: "Hel" });
  const d2 = appendEvent(session.id, { type: "assistant.delta", ephemeral: true, text: "lo" });
  const message = appendEvent(session.id, { type: "assistant.message", text: "Hello" });

  deleteDeltaRange(session.id, d1.seq, d2.seq);

  const remaining = getSnapshot(session.id);
  expect(remaining.some((e) => e.payload.type === "assistant.delta")).toBe(false);
  expect(remaining.find((e) => e.seq === message.seq)?.payload).toMatchObject({ type: "assistant.message", text: "Hello" });
});

test("deleteDeltaRange also removes assistant.reasoning_delta rows in range, leaving assistant.reasoning intact", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  appendEvent(session.id, { type: "user.message", text: "go" });
  const d1 = appendEvent(session.id, { type: "assistant.reasoning_delta", ephemeral: true, text: "let me " });
  const d2 = appendEvent(session.id, { type: "assistant.reasoning_delta", ephemeral: true, text: "think" });
  const reasoning = appendEvent(session.id, { type: "assistant.reasoning", text: "let me think" });

  deleteDeltaRange(session.id, d1.seq, d2.seq);

  const remaining = getSnapshot(session.id);
  expect(remaining.some((e) => e.payload.type === "assistant.reasoning_delta")).toBe(false);
  expect(remaining.find((e) => e.seq === reasoning.seq)?.payload).toMatchObject({
    type: "assistant.reasoning",
    text: "let me think",
  });
});

test("backfillEventCleanup removes stale deltas from non-RUNNING sessions but leaves RUNNING ones alone", async () => {
  const idle = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  appendEvent(idle.id, { type: "assistant.delta", ephemeral: true, text: "stale" });

  const running = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  db.query("UPDATE sessions SET status = 'RUNNING' WHERE id = ?").run(running.id);
  appendEvent(running.id, { type: "assistant.delta", ephemeral: true, text: "in flight" });

  backfillEventCleanup();

  expect(getSnapshot(idle.id).some((e) => e.payload.type === "assistant.delta")).toBe(false);
  expect(getSnapshot(running.id).some((e) => e.payload.type === "assistant.delta")).toBe(true);
});

// Route-level: the guard/branching logic in routes/chat.ts (anchor validation, edit-vs-retry,
// status guards) isn't exercised by the unit tests above. startRun is fire-and-forget (routes
// return 202 before it resolves), so these assert the synchronous truncate/append the route
// does itself, not the live model call it kicks off.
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
    const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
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
    const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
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

  test("route: editing a message from earlier in the conversation, not just the last one, works", async () => {
    const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
    const first = appendEvent(session.id, { type: "user.message", text: "first turn" });
    appendEvent(session.id, { type: "assistant.message", text: "reply to first" });
    appendEvent(session.id, { type: "user.message", text: "second turn" });
    appendEvent(session.id, { type: "assistant.message", text: "reply to second" });

    const res = await authedFetch(`/api/sessions/${session.id}/messages/${first.seq}/retry`, {
      method: "POST",
      body: JSON.stringify({ text: "edited first turn" }),
    });
    expect(res.status).toBe(202);

    const remaining = getSnapshot(session.id);
    const userMessages = remaining.filter((e) => e.payload.type === "user.message");
    expect(userMessages).toHaveLength(1);
    expect(userMessages[0]!.payload).toMatchObject({ text: "edited first turn" });
    expect(remaining.some((e) => e.payload.type === "assistant.message")).toBe(false);
  });

  test("route: rejects a seq that isn't a user.message", async () => {
    const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
    const reply = appendEvent(session.id, { type: "assistant.message", text: "not a user message" });

    const res = await authedFetch(`/api/sessions/${session.id}/messages/${reply.seq}/retry`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  test("route: a message sent while RUNNING is recorded as steering, not a fresh run", async () => {
    const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
    db.query("UPDATE sessions SET status = 'RUNNING' WHERE id = ?").run(session.id);

    const res = await authedFetch(`/api/sessions/${session.id}/messages`, {
      method: "POST",
      body: JSON.stringify({ text: "actually, do X instead" }),
    });
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ queued: true });

    const remaining = getSnapshot(session.id);
    const userMessages = remaining.filter((e) => e.payload.type === "user.message");
    expect(userMessages).toHaveLength(1);
    expect(userMessages[0]!.payload).toMatchObject({ interrupted: true });
  });

  test("route: a message sent while IDLE is not marked as steering", async () => {
    const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });

    const res = await authedFetch(`/api/sessions/${session.id}/messages`, {
      method: "POST",
      body: JSON.stringify({ text: "hello" }),
    });
    expect(res.status).toBe(202);

    const remaining = getSnapshot(session.id);
    const userMessages = remaining.filter((e) => e.payload.type === "user.message");
    expect(userMessages[0]!.payload).not.toHaveProperty("interrupted");
  });
}
