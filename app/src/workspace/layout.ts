// Where things live in the box workspace, and how a chat moves between projects.
//
//   <root>/memory/                    global memory
//   <root>/skills/                    global skills
//   <root>/chats/<folder>/            chats with no project
//   <root>/projects/<slug>/shared/    files every chat in the project can use
//   <root>/projects/<slug>/chats/<folder>/
//   <root>/archive/                   old chats exported as markdown, and their old workspaces
import { posix } from "node:path";
import { BoxError, type Box } from "../box/port.ts";
import { db } from "../db/client.ts";
import { getSession } from "../db/sessions.ts";
import { setSessionProject } from "../projects/projects.ts";

export const workspaceRoot = () => (process.env.BOX_WORKSPACE ?? "/workspace").replace(/\/+$/, "");
export const memoryDir = () => `${workspaceRoot()}/memory`;
export const skillsDir = () => `${workspaceRoot()}/skills`;
export const archiveDir = () => `${workspaceRoot()}/archive`;
export const projectSharedDir = (slug: string) => `${workspaceRoot()}/projects/${slug}/shared`;

function placement(sessionId: string): { folder: string; slug: string | null } {
  const row = db
    .query<{ folder: string | null; slug: string | null }, [string]>(
      "SELECT s.folder AS folder, p.slug AS slug FROM sessions s LEFT JOIN projects p ON p.id = s.project_id WHERE s.id = ?"
    )
    .get(sessionId);
  if (!row?.folder) throw new Error(`Unknown session ${sessionId}`);
  return { folder: row.folder, slug: row.slug };
}

export function chatDirIn(slug: string | null, folder: string): string {
  return slug ? `${workspaceRoot()}/projects/${slug}/chats/${folder}` : `${workspaceRoot()}/chats/${folder}`;
}

export function chatDir(sessionId: string): string {
  const { folder, slug } = placement(sessionId);
  return chatDirIn(slug, folder);
}

// The project's shared folder for a chat, or null when the chat is on its own.
export function sharedDirFor(sessionId: string): string | null {
  const { slug } = placement(sessionId);
  return slug ? projectSharedDir(slug) : null;
}

export async function ensureDir(box: Box, path: string): Promise<void> {
  await box.fs(workspaceRoot()).createDir(path, { recursive: true });
}

export async function ensureChatDir(box: Box, sessionId: string): Promise<string> {
  const dir = chatDir(sessionId);
  await ensureDir(box, dir);
  return dir;
}

export async function ensureWorkspaceDirs(box: Box): Promise<void> {
  for (const dir of [memoryDir(), skillsDir(), `${workspaceRoot()}/chats`, `${workspaceRoot()}/projects`]) await ensureDir(box, dir);
}

export async function ensureProjectDirs(box: Box, slug: string): Promise<void> {
  await ensureDir(box, projectSharedDir(slug));
  await ensureDir(box, `${workspaceRoot()}/projects/${slug}/chats`);
}

export class MoveError extends Error {
  constructor(
    message: string,
    readonly status: 404 | 409
  ) {
    super(message);
  }
}

// What the model is told after a move. Paths from earlier turns may be stale, and the note says so.
export function moveNote(projectName: string | null, sessionId: string): string {
  const dir = chatDir(sessionId);
  const shared = sharedDirFor(sessionId);
  const where = projectName ? `The chat moved into the project "${projectName}".` : "The chat left its project.";
  const sharedLine = shared ? ` The project's shared files are in ${shared}.` : " The project's shared folder is no longer reachable.";
  return `${where} Your working folder is now ${dir}.${sharedLine} Paths from earlier turns may be stale.`;
}

// Renames the folder first, then the index, and puts the folder back if the index update fails.
// Only a chat that is not working can move: a running command would lose its directory.
export async function moveChat(box: Box, sessionId: string, projectId: string | null): Promise<{ from: string; to: string }> {
  const session = getSession(sessionId);
  if (!session) throw new MoveError("Unknown chat", 404);
  if (session.status === "RUNNING") throw new MoveError("The chat is running. Stop it or wait for it to finish before moving it.", 409);
  if (session.jobId) throw new MoveError("A scheduled run belongs to its job. Move the job instead.", 409);
  if (session.projectId === projectId) {
    const dir = chatDir(sessionId);
    return { from: dir, to: dir };
  }
  const target = projectId ? db.query<{ slug: string }, [string]>("SELECT slug FROM projects WHERE id = ?").get(projectId) : null;
  if (projectId && !target) throw new MoveError("Unknown project", 404);

  const { folder } = placement(sessionId);
  const from = chatDir(sessionId);
  const to = chatDirIn(target?.slug ?? null, folder);
  const fs = box.fs(workspaceRoot());

  const hadFolder = await fs.exists(from);
  if (hadFolder) {
    if (await fs.exists(to)) throw new MoveError("The destination already has a folder for this chat.", 409);
    await fs.createDir(posix.dirname(to), { recursive: true });
    await fs.renameFile(from, to);
  } else {
    await fs.createDir(to, { recursive: true });
  }
  try {
    setSessionProject(sessionId, projectId);
  } catch (err) {
    if (hadFolder) await fs.renameFile(to, from).catch(() => {});
    throw err;
  }
  return { from, to };
}

export function isNotFound(err: unknown): boolean {
  return err instanceof BoxError && err.code === "not_found";
}
