// Deleting a chat or a project removes every trace of it: the run, the index rows, the box folder and what pointed at them.
// Each step is safe to repeat, and the sessions row goes last, so a crash part-way leaves a chat the user can delete again.
import { posix } from "node:path";
import type { ProjectImpact } from "@cortex/shared";
import { closeSession } from "../browser/agentBrowser.ts";
import { closeTerminal } from "../box/terminal.ts";
import { db } from "../db/client.ts";
import { getSession, isRunning } from "../db/sessions.ts";
import { deleteApp, listApps } from "../apps/store.ts";
import { reconcileApps } from "../apps/supervisor.ts";
import { getProject } from "../projects/projects.ts";
import { getBox, getRuntime } from "../runtime/index.ts";
import { ConversationBusy } from "../runtime/port.ts";
import { chatDir, workspaceRoot } from "../workspace/layout.ts";
import { ChatError } from "../errors.ts";
import { clearUnattended } from "./unattended.ts";

const inside = (dir: string, path: string) => path === dir || path.startsWith(`${dir}/`);

// A folder is only removed from where chats and projects live; a bad path never reaches the root or another tree.
async function removeFolder(path: string): Promise<void> {
  const dir = posix.normalize(path);
  const root = workspaceRoot();
  if (!inside(`${root}/chats`, dir) && !inside(`${root}/projects`, dir)) throw new Error(`Refusing to remove ${path}`);
  if (dir === `${root}/chats` || dir === `${root}/projects`) throw new Error(`Refusing to remove ${path}`);
  await getBox().fs(root).remove(dir, { recursive: true, force: true });
}

// An app built in a deleted folder goes with it. One built elsewhere keeps running and loses only its link to the chat.
async function retireApps(folder: string): Promise<void> {
  const stale = listApps().filter((a) => inside(folder, a.directory));
  for (const a of stale) deleteApp(a.id);
  if (stale.length) await reconcileApps();
}

async function removeChat(id: string): Promise<void> {
  const row = db.query<{ conversation_id: string | null }, [string]>("SELECT conversation_id FROM sessions WHERE id = ?").get(id);
  if (!row) return;
  const dir = chatDir(id);
  // The run goes first: it refuses a chat that is still working, and once it is gone nothing can start in this chat again.
  if (row.conversation_id) {
    try {
      await getRuntime().delete(row.conversation_id);
    } catch (err) {
      if (err instanceof ConversationBusy) throw new ChatError("The chat is still working. Stop it before deleting it.", 409);
      throw err;
    }
  }
  db.query("DELETE FROM jobs WHERE target_session_id = ?").run(id);
  clearUnattended(id);
  await Promise.all([closeTerminal(id), closeSession(id)]);
  await removeFolder(dir);
  await retireApps(dir);
  db.transaction(() => {
    db.query("UPDATE apps SET session_id = NULL WHERE session_id = ?").run(id);
    db.query("DELETE FROM secret_uses WHERE session_id = ?").run(id);
    db.query("DELETE FROM chat_fts WHERE session_id = ?").run(id);
    db.query("DELETE FROM sessions WHERE id = ?").run(id);
  })();
  clearUnattended(id);
}

export async function deleteChat(id: string): Promise<void> {
  if (!getSession(id)) throw new ChatError("Unknown chat", 404);
  if (isRunning(id)) throw new ChatError("The chat is running. Stop it before deleting it.", 409);
  await removeChat(id);
}

// What deleting a project removes, for the confirmation: its chats (archived ones too), their heartbeats and its own scheduled jobs, saved notes and apps.
export function projectImpact(projectId: string): ProjectImpact {
  const count = (sql: string, ...params: string[]) => db.query<{ n: number }, string[]>(sql).get(...params)!.n;
  const dir = `${workspaceRoot()}/projects/${getProject(projectId)?.slug}`;
  return {
    chats: count("SELECT COUNT(*) AS n FROM sessions WHERE project_id = ?", projectId),
    jobs: count(
      "SELECT COUNT(*) AS n FROM jobs WHERE project_id = ? OR target_session_id IN (SELECT id FROM sessions WHERE project_id = ?)",
      projectId,
      projectId
    ),
    notes: count("SELECT COUNT(*) AS n FROM memory WHERE project_id = ?", projectId),
    apps: listApps().filter((a) => inside(dir, a.directory)).length,
  };
}

export async function deleteProject(projectId: string): Promise<void> {
  const project = getProject(projectId);
  if (!project) throw new ChatError("Unknown project", 404);
  const chats = db.query<{ id: string }, [string]>("SELECT id FROM sessions WHERE project_id = ?").all(projectId);
  if (chats.some((c) => isRunning(c.id))) throw new ChatError("A chat in this project is running. Stop it before deleting the project.", 409);
  for (const c of chats) await removeChat(c.id);
  const dir = `${workspaceRoot()}/projects/${project.slug}`;
  await removeFolder(dir);
  await retireApps(dir);
  // Notes go by cascade; jobs have no foreign key, and a job left pointing at a missing project would fail on every run.
  db.transaction(() => {
    db.query("DELETE FROM jobs WHERE project_id = ?").run(projectId);
    db.query("DELETE FROM projects WHERE id = ?").run(projectId);
  })();
}
