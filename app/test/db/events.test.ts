// Event log truncation, FTS cleanup and delta cleanup.
import { expect, test } from "bun:test";
import { stat } from "node:fs/promises";
import { makeSession } from "../helpers/fixtures.ts";

const { backfillEventCleanup } = await import("../../src/db/sessions.ts");
const { appendEvent, getSnapshot, truncateEventsAfter, deleteDeltaRange } = await import("../../src/db/events.ts");
const { db } = await import("../../src/db/client.ts");
const { writeSessionFile, resolveInSessionDir } = await import("../../src/sessionData/store.ts");

test("truncateEventsAfter deletes attachment files that were only referenced by the discarded tail", async () => {
  const session = makeSession();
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
  const session = makeSession();
  const anchor = appendEvent(session.id, { type: "user.message", text: "first" });
  await writeSessionFile(session.id, "uploads/keepme.txt", "should survive");
  appendEvent(session.id, {
    type: "user.message",
    text: "with an attachment, later edited",
    attachments: [{ filename: "keepme.txt", relPath: "uploads/keepme.txt", kind: "text", size: 15 }],
  });

  // The edit route truncates through the anchor but spares the file the replacement message re-references.
  await truncateEventsAfter(session.id, anchor.seq - 1, { keepRelPaths: ["uploads/keepme.txt"] });

  await expect(stat(resolveInSessionDir(session.id, "uploads/keepme.txt"))).resolves.toBeDefined();
});

function ftsRowCount(sessionId: string): number {
  const { count } = db
    .query<{ count: number }, [string]>("SELECT COUNT(*) AS count FROM events_fts WHERE session_id = ?")
    .get(sessionId)!;
  return count;
}

test("truncateEventsAfter drops everything past the anchor, including its FTS rows", async () => {
  const session = makeSession();
  const anchor = appendEvent(session.id, { type: "user.message", text: "first" });
  appendEvent(session.id, { type: "assistant.message", text: "reply one" });
  appendEvent(session.id, { type: "user.message", text: "second" });

  expect(ftsRowCount(session.id)).toBe(3); // two user.message + one assistant.message

  await truncateEventsAfter(session.id, anchor.seq);

  // The status_changed event createSession appends sits before the anchor and survives; the
  // history.truncated marker replaces the discarded tail.
  const remaining = getSnapshot(session.id);
  expect(remaining).toHaveLength(3);
  expect(remaining[1]!.payload).toMatchObject({ type: "user.message", text: "first" });
  expect(remaining[2]!.payload).toMatchObject({ type: "history.truncated", afterSeq: anchor.seq });
  expect(ftsRowCount(session.id)).toBe(1);
});

test("deleteDeltaRange removes only assistant.delta rows in range, leaving the message intact", () => {
  const session = makeSession();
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
  const session = makeSession();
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
  const idle = makeSession();
  appendEvent(idle.id, { type: "assistant.delta", ephemeral: true, text: "stale" });

  const running = makeSession();
  db.query("UPDATE sessions SET status = 'RUNNING' WHERE id = ?").run(running.id);
  appendEvent(running.id, { type: "assistant.delta", ephemeral: true, text: "in flight" });

  backfillEventCleanup();

  expect(getSnapshot(idle.id).some((e) => e.payload.type === "assistant.delta")).toBe(false);
  expect(getSnapshot(running.id).some((e) => e.payload.type === "assistant.delta")).toBe(true);
});

test("truncateEventsAfter leaves a history.truncated marker above every discarded seq, so seq is never reused", async () => {
  const session = makeSession();
  appendEvent(session.id, { type: "user.message", text: "one" });
  const keep = appendEvent(session.id, { type: "assistant.message", text: "two" });
  appendEvent(session.id, { type: "user.message", text: "three" });
  const last = appendEvent(session.id, { type: "assistant.message", text: "four" });

  await truncateEventsAfter(session.id, keep.seq);

  const marker = getSnapshot(session.id).at(-1)!;
  expect(marker.payload).toEqual({ type: "history.truncated", afterSeq: keep.seq });
  expect(marker.seq).toBe(last.seq + 1);
  expect(appendEvent(session.id, { type: "user.message", text: "replacement" }).seq).toBe(last.seq + 2);
  expect(getSnapshot(session.id).map((e) => e.seq)).toEqual([...Array(keep.seq).keys()].map((n) => n + 1).concat([last.seq + 1, last.seq + 2]));
});

test("truncateEventsAfter is a no-op when nothing follows the kept event", async () => {
  const session = makeSession();
  const only = appendEvent(session.id, { type: "user.message", text: "alone" });
  const before = getSnapshot(session.id).length;
  await truncateEventsAfter(session.id, only.seq);
  expect(getSnapshot(session.id)).toHaveLength(before);
});

test("truncating twice keeps seq increasing across both markers", async () => {
  const session = makeSession();
  const first = appendEvent(session.id, { type: "user.message", text: "a" });
  for (const text of ["b", "c"]) appendEvent(session.id, { type: "user.message", text });
  await truncateEventsAfter(session.id, first.seq);
  const firstMarker = getSnapshot(session.id).at(-1)!.seq;
  appendEvent(session.id, { type: "user.message", text: "d" });
  await truncateEventsAfter(session.id, first.seq);
  const secondMarker = getSnapshot(session.id).at(-1)!.seq;
  expect(secondMarker).toBeGreaterThan(firstMarker);
});
