// Hosted mini-apps: what the agent proposed and what the user approved. The status here is the wanted state; supervisor.ts makes the box match it.
import slugifyText from "@sindresorhus/slugify";
import { posix } from "node:path";
import { db } from "../db/client.ts";

export interface App {
  id: string;
  name: string;
  command: string;
  directory: string;
  port: number;
  // The chat that proposed it.
  sessionId: string | null;
  status: "proposed" | "running" | "stopped";
  createdAt: string;
}

interface AppRow {
  id: string;
  name: string;
  command: string;
  directory: string;
  port: number;
  session_id: string | null;
  status: string;
  created_at: string;
}

const rowToApp = (r: AppRow): App => ({
  id: r.id,
  name: r.name,
  command: r.command,
  directory: r.directory,
  port: r.port,
  sessionId: r.session_id,
  status: r.status as App["status"],
  createdAt: r.created_at,
});

const WORKSPACE = "/workspace";
const MIN_PORT = 1024;
// The Cortex services themselves: app, web and the box daemon.
const RESERVED_PORTS = new Set([8102, 8103, 8104]);

export const appFolder = (id: string) => `${WORKSPACE}/apps/${id}`;
export const appLogPath = (id: string) => `${appFolder(id)}/app.log`;

export const slugify = (name: string) => slugifyText(name, { decamelize: false }).slice(0, 40).replace(/-+$/, "");

export const listApps = (): App[] => db.query<AppRow, []>("SELECT * FROM apps ORDER BY created_at").all().map(rowToApp);

export function getApp(id: string): App | null {
  const row = db.query<AppRow, [string]>("SELECT * FROM apps WHERE id = ?").get(id);
  return row ? rowToApp(row) : null;
}

function requireApp(id: string): App {
  const app = getApp(id);
  if (!app) throw new Error(`Unknown app ${id}`);
  return app;
}

function checkPort(port: number, id: string): void {
  if (!Number.isInteger(port) || port < MIN_PORT || port > 65535) throw new Error(`Port must be a whole number from ${MIN_PORT} to 65535`);
  if (RESERVED_PORTS.has(port)) throw new Error(`Port ${port} belongs to Cortex`);
  const owner = db.query<{ id: string }, [number, string]>("SELECT id FROM apps WHERE port = ? AND id != ?").get(port, id);
  if (owner) throw new Error(`Port ${port} is used by the app "${owner.id}"`);
}

function checkDirectory(directory: string): string {
  const dir = posix.normalize(directory);
  if (dir !== WORKSPACE && !dir.startsWith(`${WORKSPACE}/`)) throw new Error(`The directory must be inside ${WORKSPACE}`);
  return dir;
}

interface Proposal {
  name: string;
  command: string;
  port: number;
  directory?: string;
  sessionId?: string | null;
}

// A new app waits for approval. Changing the command, port or directory of a known one sends it back to waiting;
// the same values change nothing, so the agent can propose again freely.
export function proposeApp(p: Proposal): App {
  const id = slugify(p.name);
  if (!id) throw new Error("The name needs letters or digits");
  if (!p.command.trim()) throw new Error("The command is empty");
  const directory = checkDirectory(p.directory ?? appFolder(id));
  checkPort(p.port, id);
  const existing = getApp(id);
  if (!existing) {
    db.query("INSERT INTO apps (id, name, command, directory, port, session_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'proposed', ?)").run(
      id,
      p.name.trim(),
      p.command,
      directory,
      p.port,
      p.sessionId ?? null,
      new Date().toISOString()
    );
  } else if (existing.command !== p.command || existing.directory !== directory || existing.port !== p.port) {
    db.query("UPDATE apps SET name = ?, command = ?, directory = ?, port = ?, status = 'proposed' WHERE id = ?").run(
      p.name.trim(),
      p.command,
      directory,
      p.port,
      id
    );
  }
  return requireApp(id);
}

function setStatus(id: string, from: App["status"][], to: App["status"]): App {
  const app = requireApp(id);
  if (!from.includes(app.status)) throw new Error(`The app is ${app.status}`);
  db.query("UPDATE apps SET status = ? WHERE id = ?").run(to, id);
  return requireApp(id);
}

export const approveApp = (id: string) => setStatus(id, ["proposed"], "running");
export const startApp = (id: string) => setStatus(id, ["stopped"], "running");
export const stopApp = (id: string) => setStatus(id, ["running"], "stopped");

export function deleteApp(id: string): void {
  requireApp(id);
  db.query("DELETE FROM apps WHERE id = ?").run(id);
}
