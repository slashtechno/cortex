// Retry, edit and steer routes in routes/chat.ts. The run they start is fire-and-forget, so these assert the event-log changes the route makes synchronously.
import { afterAll, expect, test } from "bun:test";
import { makeSession } from "../helpers/fixtures.ts";
import { mockSrcModule } from "../helpers/mockModule.ts";
import { startAuthedServer } from "../helpers/routeServer.ts";

// The runs these routes start fail at model resolution, so no provider is called.
await mockSrcModule("models/registry.ts", () => ({
  resolveModel: async () => {
    throw new Error("no model in tests");
  },
}));

const { appendEvent, getSnapshot } = await import("../../src/db/events.ts");
const { db } = await import("../../src/db/client.ts");

const ctx = await startAuthedServer();
afterAll(() => ctx.stop());

const authedFetch = (path: string, init: RequestInit = {}) =>
  ctx.authedFetch(path, { ...init, headers: { ...init.headers, "Content-Type": "application/json" } });

test("plain retry keeps the anchor and drops everything after it", async () => {
  const session = makeSession();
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

test("edit replaces the anchor's text and drops everything after it", async () => {
  const session = makeSession();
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

test("editing a message from earlier in the conversation, not just the last one, works", async () => {
  const session = makeSession();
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

test("rejects a seq that isn't a user.message", async () => {
  const session = makeSession();
  const reply = appendEvent(session.id, { type: "assistant.message", text: "not a user message" });

  const res = await authedFetch(`/api/sessions/${session.id}/messages/${reply.seq}/retry`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  expect(res.status).toBe(400);
});

test("a message sent while RUNNING is recorded as steering, not a fresh run", async () => {
  const session = makeSession();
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

test("a message sent while IDLE is not marked as steering", async () => {
  const session = makeSession();

  const res = await authedFetch(`/api/sessions/${session.id}/messages`, {
    method: "POST",
    body: JSON.stringify({ text: "hello" }),
  });
  expect(res.status).toBe(202);

  const remaining = getSnapshot(session.id);
  const userMessages = remaining.filter((e) => e.payload.type === "user.message");
  expect(userMessages[0]!.payload).not.toHaveProperty("interrupted");
});
test("a retried POST carrying the same requestId stores one message, even once the session is awaiting approval", async () => {
  const session = makeSession();
  const post = () =>
    authedFetch(`/api/sessions/${session.id}/messages`, {
      method: "POST",
      body: JSON.stringify({ text: "hello", requestId: "req-1" }),
    });

  expect((await post()).status).toBe(202);
  db.query("UPDATE sessions SET status = 'WAITING_FOR_CONFIRMATION' WHERE id = ?").run(session.id);
  const retry = await post();

  expect(retry.status).toBe(202);
  expect(await retry.json()).toEqual({ duplicate: true });
  expect(getSnapshot(session.id).filter((e) => e.payload.type === "user.message")).toHaveLength(1);
});

test("different requestIds are different messages", async () => {
  const session = makeSession();
  for (const requestId of ["a", "b"]) {
    db.query("UPDATE sessions SET status = 'IDLE' WHERE id = ?").run(session.id);
    await authedFetch(`/api/sessions/${session.id}/messages`, {
      method: "POST",
      body: JSON.stringify({ text: requestId, requestId }),
    });
  }
  expect(getSnapshot(session.id).filter((e) => e.payload.type === "user.message")).toHaveLength(2);
});

test("resume starts a run for an ERROR session and refuses any other status", async () => {
  const session = makeSession();
  appendEvent(session.id, { type: "user.message", text: "go" });
  const post = () => authedFetch(`/api/sessions/${session.id}/resume`, { method: "POST" });

  expect((await post()).status).toBe(409);
  db.query("UPDATE sessions SET status = 'ERROR' WHERE id = ?").run(session.id);
  expect((await post()).status).toBe(202);
  expect(getSnapshot(session.id).filter((e) => e.payload.type === "user.message")).toHaveLength(1);
  db.query("UPDATE sessions SET status = 'RUNNING' WHERE id = ?").run(session.id);
  expect((await post()).status).toBe(409);
});
