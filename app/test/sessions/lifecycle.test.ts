import { expect, test } from "bun:test";
import { stat } from "node:fs/promises";

const { createSession, getSession } = await import("../../src/db/sessions.ts");
const { deleteSession, pruneSessionsOlderThan } = await import("../../src/sessions/lifecycle.ts");
const { sessionDir, writeSessionFile } = await import("../../src/sessionData/store.ts");
const { db } = await import("../../src/db/client.ts");

const exists = (p: string) => stat(p).then(() => true, () => false);

test("deleteSession removes the data dir and the row", async () => {
  const s = createSession({ provider: "p", model: "m" });
  await writeSessionFile(s.id, "uploads/a.txt", "x");
  await deleteSession(s.id);
  expect(getSession(s.id)).toBeNull();
  expect(await exists(sessionDir(s.id))).toBe(false);
});

test("pruneSessionsOlderThan deletes only sessions past the cutoff, with their data", async () => {
  const old = createSession({ provider: "p", model: "m" });
  const fresh = createSession({ provider: "p", model: "m" });
  await writeSessionFile(old.id, "f.txt", "x");
  db.query("UPDATE sessions SET updated_at = ? WHERE id = ?").run(new Date(Date.now() - 40 * 86_400_000).toISOString(), old.id);

  const pruned = await pruneSessionsOlderThan(30);

  expect(pruned).toBeGreaterThanOrEqual(1);
  expect(getSession(old.id)).toBeNull();
  expect(await exists(sessionDir(old.id))).toBe(false);
  expect(getSession(fresh.id)).not.toBeNull();
  await deleteSession(fresh.id);
});
