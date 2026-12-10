// Connection rows (MCP servers, mail accounts and calendar links), the tools each offered at its last listing, and which projects offer it.
import type { Database } from "bun:sqlite";
import type { ConnectionAuth, ConnectionStatus, RuleVerdict } from "@cortex/shared";
import { newId } from "./db.ts";

export type Connection = {
  id: string;
  name: string;
  url: string;
  allowHost: string | null;
  auth: ConnectionAuth;
  header: string | null;
  credentials: string | null;
  /** For mail, the folders it may read and change; `*` is every folder. Null for other kinds. */
  mailboxes: string[] | null;
  /** For mail, patterns for recipients whose mail it may read and change in any folder. */
  addresses: string[] | null;
  status: ConnectionStatus;
  error: string | null;
  listedAt: number | null;
  createdAt: number;
};
export type ConnectionTool = {
  connectionId: string;
  name: string;
  description: string;
  schema: Record<string, unknown>;
  readOnly: boolean;
  destructive: boolean;
  openWorld: boolean;
  policy: RuleVerdict | null;
};
export type ListedTool = Omit<ConnectionTool, "connectionId" | "policy">;

type Row = {
  id: string;
  name: string;
  url: string;
  allow_host: string | null;
  auth: ConnectionAuth;
  header: string | null;
  credentials: string | null;
  config: string | null;
  status: ConnectionStatus;
  error: string | null;
  listed_at: number | null;
  created_at: number;
};
const toConnection = (r: Row): Connection => ({
  id: r.id,
  name: r.name,
  url: r.url,
  allowHost: r.allow_host,
  auth: r.auth,
  header: r.header,
  credentials: r.credentials,
  mailboxes: r.config ? ((JSON.parse(r.config) as { mailboxes?: string[] }).mailboxes ?? null) : null,
  addresses: r.config ? ((JSON.parse(r.config) as { addresses?: string[] }).addresses ?? []) : null,
  status: r.status,
  error: r.error,
  listedAt: r.listed_at,
  createdAt: r.created_at,
});
type ToolRow = { connection_id: string; name: string; description: string; schema: string; read_only: number; destructive: number; open_world: number; policy: RuleVerdict | null };
const toTool = (r: ToolRow): ConnectionTool => ({
  connectionId: r.connection_id,
  name: r.name,
  description: r.description,
  schema: JSON.parse(r.schema),
  readOnly: !!r.read_only,
  destructive: !!r.destructive,
  openWorld: !!r.open_world,
  policy: r.policy,
});

export function createConnectionRows(db: Database, now: () => number, changed: (resource: "connection", id: string) => void) {
  const connection = (id: string): Connection | null => {
    const r = db.query<Row, [string]>("SELECT * FROM connections WHERE id = ?").get(id);
    return r ? toConnection(r) : null;
  };
  return {
    connection,

    connections(): Connection[] {
      return db.query<Row, []>("SELECT * FROM connections ORDER BY name").all().map(toConnection);
    },

    connectionNameTaken(name: string): boolean {
      return !!db.query("SELECT 1 FROM connections WHERE name = ?").get(name);
    },

    /** Offered in every project that exists now. */
    createConnection(o: { name: string; url: string; auth: ConnectionAuth; header: string | null; credentials: string | null; allowHost: string | null }): Connection {
      const id = newId("c");
      db.run("INSERT INTO connections (id, home_id, name, url, auth, header, credentials, allow_host, created_at) VALUES (?, 'home', ?, ?, ?, ?, ?, ?, ?)", [
        id,
        o.name,
        o.url,
        o.auth,
        o.header,
        o.credentials,
        o.allowHost,
        now(),
      ]);
      db.run("INSERT INTO project_connections (project_id, connection_id) SELECT id, ? FROM projects", [id]);
      changed("connection", id);
      return connection(id)!;
    },

    /** What a mail connection may read and change: folders, and recipients in any folder. */
    setMailScope(id: string, scope: { mailboxes: string[]; addresses: string[] }) {
      db.run("UPDATE connections SET config = ? WHERE id = ?", [JSON.stringify(scope), id]);
      changed("connection", id);
    },

    setConnection(id: string, patch: Partial<Pick<Connection, "auth" | "credentials" | "status" | "error" | "listedAt" | "url" | "header" | "allowHost">>) {
      const cols: Record<string, string> = { auth: "auth", credentials: "credentials", status: "status", error: "error", listedAt: "listed_at", url: "url", header: "header", allowHost: "allow_host" };
      const keys = Object.keys(patch) as (keyof typeof patch)[];
      if (!keys.length) return;
      db.run(`UPDATE connections SET ${keys.map((k) => `${cols[k]} = ?`).join(", ")} WHERE id = ?`, [...keys.map((k) => patch[k] ?? null), id]);
      changed("connection", id);
    },

    deleteConnection(id: string): boolean {
      const ok = db.run("DELETE FROM connections WHERE id = ?", [id]).changes > 0;
      if (ok) changed("connection", id);
      return ok;
    },

    connectionTools(connectionId?: string): ConnectionTool[] {
      return (
        connectionId
          ? db.query<ToolRow, [string]>("SELECT * FROM connection_tools WHERE connection_id = ? ORDER BY name").all(connectionId)
          : db.query<ToolRow, []>("SELECT * FROM connection_tools ORDER BY connection_id, name").all()
      ).map(toTool);
    },

    /** Replaces the listing; policies of tools still offered are kept. */
    replaceConnectionTools(connectionId: string, tools: ListedTool[]) {
      const keep = new Map(
        db
          .query<{ name: string; policy: RuleVerdict | null }, [string]>("SELECT name, policy FROM connection_tools WHERE connection_id = ?")
          .all(connectionId)
          .map((r) => [r.name, r.policy]),
      );
      db.run("DELETE FROM connection_tools WHERE connection_id = ?", [connectionId]);
      for (const t of tools)
        db.run("INSERT INTO connection_tools (connection_id, name, description, schema, read_only, destructive, open_world, policy) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
          connectionId,
          t.name,
          t.description,
          JSON.stringify(t.schema),
          t.readOnly ? 1 : 0,
          t.destructive ? 1 : 0,
          t.openWorld ? 1 : 0,
          keep.get(t.name) ?? null,
        ]);
      db.run("UPDATE connections SET listed_at = ? WHERE id = ?", [now(), connectionId]);
      changed("connection", connectionId);
    },

    setToolPolicy(connectionId: string, name: string, policy: RuleVerdict | null): boolean {
      const ok = db.run("UPDATE connection_tools SET policy = ? WHERE connection_id = ? AND name = ?", [policy, connectionId, name]).changes > 0;
      if (ok) changed("connection", connectionId);
      return ok;
    },

    connectionProjects(connectionId: string): string[] {
      return db
        .query<{ project_id: string }, [string]>("SELECT project_id FROM project_connections WHERE connection_id = ?")
        .all(connectionId)
        .map((r) => r.project_id);
    },

    setConnectionProjects(connectionId: string, projectIds: string[]) {
      db.run("DELETE FROM project_connections WHERE connection_id = ?", [connectionId]);
      for (const p of projectIds) db.run("INSERT OR IGNORE INTO project_connections (project_id, connection_id) SELECT id, ? FROM projects WHERE id = ?", [connectionId, p]);
      changed("connection", connectionId);
    },

    /** Ready connections a project offers. */
    projectConnections(projectId: string): Connection[] {
      return db
        .query<Row, [string]>("SELECT c.* FROM connections c JOIN project_connections pc ON pc.connection_id = c.id WHERE pc.project_id = ? AND c.status = 'ready' ORDER BY c.name")
        .all(projectId)
        .map(toConnection);
    },
  };
}
