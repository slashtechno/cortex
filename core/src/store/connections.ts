// Connection rows (MCP servers, mail accounts and calendar links), the tools each offered at its last listing, and which projects offer it.
import type { Database } from "bun:sqlite";
import type { ConnectionStatus, InAuto, RuleVerdict } from "@cortex/shared";
import { newId } from "./db.ts";
import { offerEverywhere } from "./offers.ts";
import { freeSlug } from "./slug.ts";

// A tool's name is cut at 64 characters with the slug in it.
const SLUG_CHARS = 24;

export type Connection = {
  id: string;
  /** Its part of its tools' names, which never changes. */
  slug: string;
  /** What the user calls it. */
  name: string;
  url: string;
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
  inAuto: InAuto;
  policy: RuleVerdict | null;
};
export type ListedTool = Omit<ConnectionTool, "connectionId" | "policy">;

type Row = {
  id: string;
  slug: string;
  name: string;
  url: string;
  credentials: string | null;
  config: string | null;
  status: ConnectionStatus;
  error: string | null;
  listed_at: number | null;
  created_at: number;
};
const toConnection = (r: Row): Connection => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  url: r.url,
  credentials: r.credentials,
  mailboxes: r.config ? ((JSON.parse(r.config) as { mailboxes?: string[] }).mailboxes ?? null) : null,
  addresses: r.config ? ((JSON.parse(r.config) as { addresses?: string[] }).addresses ?? []) : null,
  status: r.status,
  error: r.error,
  listedAt: r.listed_at,
  createdAt: r.created_at,
});
type ToolRow = { connection_id: string; name: string; description: string; schema: string; read_only: number; in_auto: InAuto; policy: RuleVerdict | null };
const toTool = (r: ToolRow): ConnectionTool => ({
  connectionId: r.connection_id,
  name: r.name,
  description: r.description,
  schema: JSON.parse(r.schema),
  readOnly: !!r.read_only,
  inAuto: r.in_auto,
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
      return db.query<Row, []>("SELECT * FROM connections ORDER BY name COLLATE NOCASE").all().map(toConnection);
    },

    /** Whether a connection other than `except` has this name, in any case: an approval tells two apart by it. */
    connectionNameTaken(name: string, except = ""): boolean {
      return !!db.query("SELECT 1 FROM connections WHERE name = ? COLLATE NOCASE AND id <> ?").get(name, except);
    },

    /** Available in every project that exists now. Its slug comes from this first name. */
    createConnection(o: { name: string; url: string; credentials: string | null }): Connection {
      const id = newId("c");
      const taken = (s: string) => !!db.query("SELECT 1 FROM connections WHERE slug = ?").get(s);
      const slug = freeSlug(o.name, { fallback: "connection", taken, max: SLUG_CHARS });
      db.run("INSERT INTO connections (id, home_id, slug, name, url, credentials, created_at) VALUES (?, 'home', ?, ?, ?, ?, ?)", [id, slug, o.name, o.url, o.credentials, now()]);
      offerEverywhere(db, "connection", id);
      changed("connection", id);
      return connection(id)!;
    },

    /** What a mail connection may read and change: folders, and recipients in any folder. */
    setMailScope(id: string, scope: { mailboxes: string[]; addresses: string[] }) {
      db.run("UPDATE connections SET config = ? WHERE id = ?", [JSON.stringify(scope), id]);
      changed("connection", id);
    },

    setConnection(id: string, patch: Partial<Pick<Connection, "name" | "credentials" | "status" | "error" | "listedAt" | "url">>) {
      const cols: Record<string, string> = { name: "name", credentials: "credentials", status: "status", error: "error", listedAt: "listed_at", url: "url" };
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

    /** The tools of the latest listing. */
    connectionTools(connectionId: string): ConnectionTool[] {
      return db.query<ToolRow, [string]>("SELECT * FROM connection_tools WHERE connection_id = ? AND listed ORDER BY name").all(connectionId).map(toTool);
    },

    /** Replaces the listing. A tool it leaves out keeps only its policy, for when a later one has it again. */
    replaceConnectionTools(connectionId: string, tools: ListedTool[]) {
      db.run("UPDATE connection_tools SET listed = 0 WHERE connection_id = ?", [connectionId]);
      for (const t of tools)
        db.run(
          `INSERT INTO connection_tools (connection_id, name, description, schema, read_only, in_auto) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT DO UPDATE SET description = excluded.description, schema = excluded.schema, read_only = excluded.read_only, in_auto = excluded.in_auto, listed = 1`,
          [connectionId, t.name, t.description, JSON.stringify(t.schema), t.readOnly ? 1 : 0, t.inAuto],
        );
      db.run("DELETE FROM connection_tools WHERE connection_id = ? AND NOT listed AND policy IS NULL", [connectionId]);
      db.run("UPDATE connections SET listed_at = ? WHERE id = ?", [now(), connectionId]);
      changed("connection", connectionId);
    },

    setToolPolicy(connectionId: string, name: string, policy: RuleVerdict | null): boolean {
      const ok = db.run("UPDATE connection_tools SET policy = ? WHERE connection_id = ? AND name = ?", [policy, connectionId, name]).changes > 0;
      if (ok) changed("connection", connectionId);
      return ok;
    },

    /** Connections a project offers, whatever their status; by slug, so a rename leaves the order of a task's tools. */
    projectConnections(projectId: string): Connection[] {
      return db.query<Row, [string]>("SELECT c.* FROM connections c JOIN project_connections pc ON pc.connection_id = c.id WHERE pc.project_id = ? ORDER BY c.slug").all(projectId).map(toConnection);
    },
  };
}
