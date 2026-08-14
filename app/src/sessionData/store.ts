// Per-session file storage — app-only, NEVER mounted into the exec
// container (unlike data/workspace, which is the ts_workspace volume shared
// with exec for workspace_exec). This is where human uploads and
// agent-created artifacts (SVGs, scripts, downloaded images) live, browsable
// via the web UI's files panel and readable/writable by the agent through
// tools/sessionFiles.ts. Keeping it out of the exec-shared volume is the
// actual trust boundary: files here are visible to the user and app only
// until explicitly exported into the workspace (session_files_export).
//
// Path-escape guard follows the same shape as workspace.ts's
// resolveInWorkspace and skills/safeName.ts's assertSafeSkillName — model-
// or client-supplied paths are untrusted input joined onto a base directory.
import { mkdir, readFile, writeFile, readdir, stat, rm, copyFile } from "node:fs/promises";
import { resolve, relative, join, dirname, basename } from "node:path";
import type { AttachmentKind, SessionFileMeta } from "@cortex/shared";
import { classify } from "../attachments/attachments.ts";

const SESSION_DATA_PATH = process.env.CORTEX_SESSION_DATA_PATH ?? "data/session-data";

export function sessionDir(sessionId: string): string {
  return resolve(SESSION_DATA_PATH, sessionId);
}

// Resolves a path within a session's data dir, rejecting any escape attempt
// ("../../etc/passwd", an absolute path, a symlink hop) the same way
// resolveInWorkspace does for the exec workspace.
export function resolveInSessionDir(sessionId: string, path: string): string {
  const base = sessionDir(sessionId);
  const full = resolve(base, path.replace(/^\/+/, ""));
  if (full !== base && !full.startsWith(base + "/")) {
    throw new Error(`Path "${path}" escapes the session data directory`);
  }
  return full;
}

export async function readSessionFile(sessionId: string, path: string): Promise<string> {
  return readFile(resolveInSessionDir(sessionId, path), "utf-8");
}

export async function writeSessionFile(sessionId: string, path: string, content: string): Promise<SessionFileMeta> {
  const full = resolveInSessionDir(sessionId, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, content, "utf-8");
  const s = await stat(full);
  return { path, kind: classify(basename(path)), size: s.size, createdBy: "agent", updatedAt: new Date(s.mtimeMs).toISOString() };
}

export async function deleteSessionFile(sessionId: string, path: string): Promise<void> {
  await rm(resolveInSessionDir(sessionId, path), { recursive: true, force: true });
}

// Lists every file under the session dir, recursively — uploads land under
// uploads/ (see attachments.ts), agent-written files anywhere else; the
// files panel doesn't care which subtree a file came from, only createdBy.
export async function listSessionFiles(sessionId: string): Promise<SessionFileMeta[]> {
  const base = sessionDir(sessionId);
  await mkdir(base, { recursive: true });
  const out: SessionFileMeta[] = [];
  async function walk(dir: string) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full);
      } else {
        const s = await stat(full);
        const relPath = relative(base, full);
        out.push({
          path: relPath,
          kind: classify(e.name),
          size: s.size,
          createdBy: relPath.startsWith("uploads/") ? "user" : "agent",
          updatedAt: new Date(s.mtimeMs).toISOString(),
        });
      }
    }
  }
  await walk(base);
  return out;
}

// session_files_export / session_files_import — the deliberate bridge
// between the app-only session dir and the exec-shared workspace. Copying
// (not moving) either direction: exporting to compute on a file shouldn't
// delete the user's copy, and importing a result back shouldn't remove it
// from the workspace where a follow-up workspace_exec might still want it.
export async function exportToWorkspace(sessionId: string, sessionPath: string, workspaceRoot: string, workspacePath: string): Promise<void> {
  const src = resolveInSessionDir(sessionId, sessionPath);
  const dstBase = resolve(workspaceRoot);
  const dst = resolve(dstBase, workspacePath.replace(/^\/+/, ""));
  if (dst !== dstBase && !dst.startsWith(dstBase + "/")) {
    throw new Error(`Path "${workspacePath}" escapes the workspace`);
  }
  await mkdir(dirname(dst), { recursive: true });
  await copyFile(src, dst);
}

export async function importFromWorkspace(sessionId: string, workspaceRoot: string, workspacePath: string, sessionPath: string): Promise<SessionFileMeta> {
  const srcBase = resolve(workspaceRoot);
  const src = resolve(srcBase, workspacePath.replace(/^\/+/, ""));
  if (src !== srcBase && !src.startsWith(srcBase + "/")) {
    throw new Error(`Path "${workspacePath}" escapes the workspace`);
  }
  const dst = resolveInSessionDir(sessionId, sessionPath);
  await mkdir(dirname(dst), { recursive: true });
  await copyFile(src, dst);
  const s = await stat(dst);
  return { path: sessionPath, kind: classify(basename(sessionPath)), size: s.size, createdBy: "agent", updatedAt: new Date(s.mtimeMs).toISOString() };
}
