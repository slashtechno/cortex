import { rm } from "node:fs/promises";
import { db } from "../db/client.ts";
import { getSession } from "../db/sessions.ts";
import { sessionDir } from "../sessionData/store.ts";
import { workspaceDir } from "../sessionData/workspacePaths.ts";
import { destroySandbox, releaseTerminalPinNow } from "../sandbox/manager.ts";

// Files and the container go first, the row last: a crash midway leaves a row that the retention
// prune deletes later, never an orphaned data dir. Events and processes cascade from the row and a
// trigger clears events_fts.
export async function deleteSession(sessionId: string): Promise<void> {
  // Not destroySandboxUnlessPinned: an open terminal must not keep a deleted session's container alive.
  releaseTerminalPinNow(sessionId);
  await destroySandbox(sessionId).catch((err) =>
    console.error(`Session ${sessionId}: failed to tear down sandbox on delete:`, err)
  );
  await rm(sessionDir(sessionId), { recursive: true, force: true });
  // A scheduled run's workspace belongs to its job and outlives the run.
  if (!getSession(sessionId)?.jobId) await rm(workspaceDir(sessionId), { recursive: true, force: true });
  db.query("DELETE FROM jobs WHERE target_session_id = ?").run(sessionId);
  db.query("DELETE FROM sessions WHERE id = ?").run(sessionId);
}

// Boot only, after orphaned-run reconcile, so a session RUNNING across a restart is not swept.
export async function pruneSessionsOlderThan(days: number): Promise<number> {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const stale = db.query<{ id: string }, [string]>("SELECT id FROM sessions WHERE updated_at < ?").all(cutoff);
  for (const { id } of stale) await deleteSession(id);
  return stale.length;
}
