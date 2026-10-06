// Per-session file storage. App-only: never mounted into the exec container, unlike data/workspace.
// Files stay between the user and app until session_files_export copies them into the workspace.
import { mkdir, readFile, writeFile, readdir, stat, rm, copyFile } from "node:fs/promises";
import { resolve, relative, join, dirname, basename } from "node:path";
import type { SessionFileMeta } from "@cortex/shared";
import { classify } from "../attachments/attachments.ts";
import { dataPath } from "../config/paths.ts";
import { confineToDir } from "../lib/confine.ts";

const SESSION_DATA_PATH = dataPath("CORTEX_SESSION_DATA_PATH", "session-data");

export function sessionDir(sessionId: string): string {
  return resolve(SESSION_DATA_PATH, sessionId);
}

// Lexical check only; it does not follow symlinks. File reads and writes in this module use
// confineInSessionDir.
export function resolveInSessionDir(sessionId: string, path: string): string {
  const base = sessionDir(sessionId);
  const full = resolve(base, path.replace(/^\/+/, ""));
  if (full !== base && !full.startsWith(base + "/")) {
    throw new Error(`Path "${path}" escapes the session data directory`);
  }
  return full;
}

export function confineInSessionDir(sessionId: string, path: string): Promise<string> {
  return confineToDir(sessionDir(sessionId), path.replace(/^\/+/, ""), "the session data directory");
}

export async function readSessionFile(sessionId: string, path: string): Promise<string> {
  return readFile(await confineInSessionDir(sessionId, path), "utf-8");
}

export async function writeSessionFile(
  sessionId: string,
  path: string,
  content: string | Uint8Array
): Promise<SessionFileMeta> {
  const full = await confineInSessionDir(sessionId, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, content, typeof content === "string" ? "utf-8" : undefined);
  const s = await stat(full);
  return { path, kind: classify(basename(path)), size: s.size, createdBy: "agent", updatedAt: new Date(s.mtimeMs).toISOString() };
}

// Where an uploaded PDF's extracted text is cached, next to the upload.
export const pdfTextPath = (relPath: string) => `${relPath}.txt`;

export async function deleteSessionFile(sessionId: string, path: string): Promise<void> {
  await rm(await confineInSessionDir(sessionId, path), { recursive: true, force: true });
}

// Every file under the session dir, recursively. Files under uploads/ are the user's; the rest are the agent's.
export async function listSessionFiles(sessionId: string): Promise<SessionFileMeta[]> {
  const base = sessionDir(sessionId);
  await mkdir(base, { recursive: true });
  const out: SessionFileMeta[] = [];
  async function walk(dir: string) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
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

// Copies, not moves, in both directions: the original stays where the user or a later
// workspace_exec expects it.
export async function exportToWorkspace(sessionId: string, sessionPath: string, workspaceRoot: string, workspacePath: string): Promise<void> {
  const src = await confineInSessionDir(sessionId, sessionPath);
  const dst = await confineToDir(workspaceRoot, workspacePath.replace(/^\/+/, ""), "the workspace");
  await mkdir(dirname(dst), { recursive: true });
  await copyFile(src, dst);
}

export async function importFromWorkspace(sessionId: string, workspaceRoot: string, workspacePath: string, sessionPath: string): Promise<SessionFileMeta> {
  const src = await confineToDir(workspaceRoot, workspacePath.replace(/^\/+/, ""), "the workspace");
  const dst = await confineInSessionDir(sessionId, sessionPath);
  await mkdir(dirname(dst), { recursive: true });
  await copyFile(src, dst);
  const s = await stat(dst);
  return { path: sessionPath, kind: classify(basename(sessionPath)), size: s.size, createdBy: "agent", updatedAt: new Date(s.mtimeMs).toISOString() };
}
