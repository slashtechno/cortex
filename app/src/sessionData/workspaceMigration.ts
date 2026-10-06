// One-time layout change at boot: the old workspace was one global folder, so its files move to `shared`
// and each session's spill files move into that session's own workspace. Safe to run on every boot.
import { lstat, mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { getSession } from "../db/sessions.ts";
import { SESSIONS_ROOT, SHARED_PATH, WORKSPACE_ROOT, workspaceKey } from "./workspacePaths.ts";

const LAYOUT_DIRS = new Set(["sessions", "shared"]);
const SPILL_DIR = ".tool-output";
const LOOSE_SPILLS = "old-tool-output";
// A temporary copy that was never cleaned up; nothing to keep.
const DISCARDED = new Set([".attachment-pdf-tmp"]);

// Until now every sandbox could write to this folder, so any name in it may be a planted symlink. `rm` on a
// link removes only the link; nothing here walks or deletes through one.
async function dropIfSymlink(path: string): Promise<boolean> {
  if (!(await lstat(path).catch(() => null))?.isSymbolicLink()) return false;
  await rm(path, { force: true });
  return true;
}

export async function migrateWorkspaceLayout(): Promise<{ movedToShared: number; spillDirsMoved: number }> {
  for (const dir of LAYOUT_DIRS) await dropIfSymlink(join(WORKSPACE_ROOT, dir));
  await mkdir(SESSIONS_ROOT, { recursive: true });
  await mkdir(SHARED_PATH, { recursive: true });
  let movedToShared = 0;
  let spillDirsMoved = 0;

  for (const entry of await readdir(WORKSPACE_ROOT)) {
    if (LAYOUT_DIRS.has(entry) || entry === SPILL_DIR) continue;
    const from = join(WORKSPACE_ROOT, entry);
    if (DISCARDED.has(entry)) {
      await rm(from, { recursive: true, force: true });
      continue;
    }
    // A name already in `shared` (a half-finished earlier move) stays where it is rather than being overwritten.
    await rename(from, join(SHARED_PATH, entry)).then(
      () => movedToShared++,
      (err) => console.warn(`Workspace migration: left "${entry}" in place:`, err)
    );
  }

  // Spill pointers in recorded events read `.tool-output/<sessionId>/...`, relative to the session's workspace.
  const legacySpills = join(WORKSPACE_ROOT, SPILL_DIR);
  await dropIfSymlink(legacySpills);
  for (const sessionId of await readdir(legacySpills, { withFileTypes: true }).catch(() => [])) {
    const from = join(legacySpills, sessionId.name);
    if (sessionId.isSymbolicLink()) {
      await rm(from, { force: true });
      continue;
    }
    // Loose files from an older spill format belong to no session; kept rather than deleted.
    if (!sessionId.isDirectory()) {
      await mkdir(join(SHARED_PATH, LOOSE_SPILLS), { recursive: true });
      await rename(from, join(SHARED_PATH, LOOSE_SPILLS, sessionId.name)).catch(() => {});
      continue;
    }
    if (!getSession(sessionId.name)) {
      await rm(from, { recursive: true, force: true });
      continue;
    }
    const to = join(SESSIONS_ROOT, workspaceKey(sessionId.name), SPILL_DIR, sessionId.name);
    await mkdir(join(to, ".."), { recursive: true });
    await rename(from, to).then(
      () => spillDirsMoved++,
      (err) => console.warn(`Workspace migration: left spill files of ${sessionId.name} in place:`, err)
    );
  }
  await rm(legacySpills, { recursive: true, force: true });

  return { movedToShared, spillDirsMoved };
}
