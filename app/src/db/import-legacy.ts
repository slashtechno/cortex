// One-time importer, run once per data dir at cutover — never a compatibility shim (see the
// rewrite plan's "Data continuity: one-time import, not format compatibility"). The old schema's
// jobs/sessions tables carry a `mode` column (basic/ask/dangerous) the new three-tier trust model
// has no equivalent for, and sessions gained a real `job_id` FK the old schema never had — a
// scheduled job's session used to be linked back to its job only by title === job.name (see
// scheduler/tick.ts's old createSession call), which this importer reconstructs as a best-effort
// match, not a guarantee (a run_once job that already fired and deleted itself leaves no job row
// to match against — that session correctly imports with job_id = NULL, not an error).
//
// Deliberately does NOT run this as a normal migrate.ts/dbmate step: the new schema's own
// migration file (20260912120000_initial_schema.sql) uses CREATE TABLE IF NOT EXISTS, which
// no-ops against an already-existing old-shaped table — booting the rewrite branch directly
// against a copied legacy data/ would mark the migration "applied" while jobs/sessions silently
// keep their OLD columns forever. Building the new schema at a FRESH path and copying rows across
// (the migration file's own comment prescribes exactly this) sidesteps that trap entirely.
// bun:sqlite and node:fs/path only, deliberately — NOT db/client.ts or db/events.ts. Both pull in
// the shared `db` singleton, whose module load runs runMigrations() against whatever
// CORTEX_DB_PATH happens to resolve to (repo data/ by default outside a test process). A tool
// whose whole job is operating on an arbitrary external DB file must never share that singleton
// — confirmed the hard way while building this: an earlier version imported db/events.ts for its
// indexableText() helper, which loaded client.ts, which tried to re-run migrations against the
// live repo data/cortex.db as a side effect of nothing more than `bun run`-ing this file. Caught
// before anything broke (CREATE TABLE IF NOT EXISTS no-ops are safe; the failure surfaced on a
// later CREATE INDEX referencing a column the old table doesn't have), but the fix is structural:
// this file opens its own two Database handles and touches no other module that reaches client.ts.
import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { runMigrations } from "./migrate.ts";
import { decrypt } from "../vault/crypto.ts";

// Duplicated from events.ts's own indexableText (not imported — see the module comment above).
// Only these two payload types carry search_chats-indexable text.
function indexableText(payload: { type: string; text?: string }): string | null {
  if (payload.type === "user.message" || payload.type === "assistant.message") return payload.text ?? null;
  return null;
}

export interface ImportSummary {
  jobsImported: number;
  sessionsImported: number;
  sessionsMatchedToJob: number;
  eventsImported: number;
  eventsDroppedDeltas: number;
  eventsDroppedOrphaned: number;
  vaultKeys: string[];
}

interface LegacyJobRow {
  id: string;
  name: string;
  cron: string;
  goal: string;
  provider: string | null;
  model: string | null;
  status: string;
  run_once: number;
  retry_pending: number;
  last_run_at: string | null;
  next_run_at: string | null;
  created_at: string;
}

interface LegacySessionRow {
  id: string;
  user: string;
  title: string | null;
  status: string;
  provider: string;
  model: string;
  reasoning_effort: string | null;
  trigger: string;
  real_browser_enabled: number;
  heartbeat_enabled: number;
  heartbeat_interval_minutes: number;
  heartbeat_last_fired_at: string | null;
  created_at: string;
  updated_at: string;
}

interface LegacyEventRow {
  session_id: string;
  seq: number;
  type: string;
  payload: string;
  ts: string;
}

// assistant.delta/assistant.reasoning_delta rows are pure streaming artifacts (see events.ts's
// deleteDeltaRange comment — 91% of all rows in a live DB) — never replayed into model context,
// and the live system already deletes them turn-by-turn. An old DB that predates that cleanup, or
// that crashed mid-turn before cleanup ran, may still have some sitting around; skip them here too
// rather than importing dead weight, but count what's dropped instead of a silent truncation.
const DROPPED_EVENT_TYPES = new Set(["assistant.delta", "assistant.reasoning_delta"]);

export function importLegacyDataDir(dataDir: string): ImportSummary {
  const oldDbPath = join(dataDir, "cortex.db");
  const newDbPath = join(dataDir, "cortex.db.new");
  if (!existsSync(oldDbPath)) throw new Error(`No legacy database at ${oldDbPath}`);
  // A leftover cortex.db.new from an earlier aborted run would make runMigrations() no-op against
  // its already-applied schema_migrations table, same trap as importing straight over the old
  // file — refuse instead of silently reusing a stale target.
  if (existsSync(newDbPath)) {
    throw new Error(`${newDbPath} already exists — remove it before re-running the import`);
  }

  runMigrations(newDbPath);

  const oldDb = new Database(oldDbPath, { readonly: true });
  const newDb = new Database(newDbPath);
  newDb.exec("PRAGMA foreign_keys = ON;");

  try {
    // Defensive: confirm the fresh DB actually has the new shape before writing a single row —
    // if this ever trips, runMigrations() silently no-op'd for some other reason and every insert
    // below would otherwise fail cryptically (or worse, "succeed" against the wrong columns).
    const sessionCols = newDb.query<{ name: string }, []>("PRAGMA table_info(sessions)").all();
    const colNames = new Set(sessionCols.map((c) => c.name));
    if (!colNames.has("job_id") || colNames.has("mode")) {
      throw new Error("Target database does not have the expected new-shape sessions table — aborting import");
    }

    const jobs = oldDb.query<LegacyJobRow, []>("SELECT * FROM jobs").all();
    const jobIdByName = new Map<string, string>();
    for (const job of jobs) {
      newDb
        .query(
          `INSERT INTO jobs (id, name, cron, goal, provider, model, status, run_once, retry_pending, last_run_at, next_run_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          job.id,
          job.name,
          job.cron,
          job.goal,
          job.provider,
          job.model,
          job.status,
          job.run_once,
          job.retry_pending,
          job.last_run_at,
          job.next_run_at,
          job.created_at
        );
      jobIdByName.set(job.name, job.id);
    }

    const sessions = oldDb.query<LegacySessionRow, []>("SELECT * FROM sessions").all();
    let sessionsMatchedToJob = 0;
    for (const s of sessions) {
      // Old scheduled sessions were titled exactly job.name (scheduler/tick.ts's old
      // createSession call) — the only link between a job and its runs before job_id existed.
      // A one-shot job that already fired and self-deleted leaves no row to match; NULL is
      // correct there, not a failure.
      const jobId = s.trigger === "scheduled" && s.title ? (jobIdByName.get(s.title) ?? null) : null;
      if (jobId) sessionsMatchedToJob++;
      newDb
        .query(
          `INSERT INTO sessions (id, user, title, status, provider, model, reasoning_effort, trigger, job_id,
             real_browser_enabled, heartbeat_enabled, heartbeat_interval_minutes, heartbeat_last_fired_at,
             created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          s.id,
          s.user,
          s.title,
          s.status,
          s.provider,
          s.model,
          s.reasoning_effort,
          s.trigger,
          jobId,
          s.real_browser_enabled,
          s.heartbeat_enabled,
          s.heartbeat_interval_minutes,
          s.heartbeat_last_fired_at,
          s.created_at,
          s.updated_at
        );
    }

    const sessionIds = new Set(sessions.map((s) => s.id));
    const events = oldDb.query<LegacyEventRow, []>("SELECT * FROM events ORDER BY session_id, seq").all();
    let eventsImported = 0;
    let eventsDroppedDeltas = 0;
    let eventsDroppedOrphaned = 0;
    for (const e of events) {
      // Rows whose session_id has no matching sessions row at all — a pre-existing gap in the
      // legacy data (confirmed against the live DB: some past cleanup path left orphaned event
      // rows behind), not something this import creates. The new schema's events table has the
      // same FK, and there's no session left to attach these to anyway, so they're dropped and
      // counted rather than either crashing the import or silently vanishing.
      if (!sessionIds.has(e.session_id)) {
        eventsDroppedOrphaned++;
        continue;
      }
      if (DROPPED_EVENT_TYPES.has(e.type)) {
        eventsDroppedDeltas++;
        continue;
      }
      newDb
        .query("INSERT INTO events (session_id, seq, type, payload, ts) VALUES (?, ?, ?, ?, ?)")
        .run(e.session_id, e.seq, e.type, e.payload, e.ts);
      eventsImported++;
      // Old event payload shapes with no new-schema equivalent still land here as opaque,
      // display-only rows (see the plan's "Data continuity" section) — indexableText() only
      // recognizes user.message/assistant.message either way, so this degrades safely.
      let parsed: { type: string; text?: string } | null = null;
      try {
        parsed = JSON.parse(e.payload) as { type: string; text?: string };
      } catch {
        parsed = null;
      }
      const text = parsed ? indexableText(parsed) : null;
      if (text) {
        newDb
          .query("INSERT INTO events_fts (session_id, seq, text) VALUES (?, ?, ?)")
          .run(e.session_id, e.seq, text);
      }
    }

    // Skills, auth_sessions, and processes are deliberately not imported: skills are re-proposed/
    // re-approved fresh under the new tier model (each needs a tier assignment the old system
    // never had), auth sessions are just re-login, and processes are PIDs from a process tree
    // that no longer exists.

    return {
      jobsImported: jobs.length,
      sessionsImported: sessions.length,
      sessionsMatchedToJob,
      eventsImported,
      eventsDroppedDeltas,
      eventsDroppedOrphaned,
      vaultKeys: [],
    };
  } finally {
    oldDb.close();
    newDb.close();
  }
}

// Swaps the freshly-imported DB into place, keeping the original as a .bak — separated from
// importLegacyDataDir itself so a caller can inspect/verify cortex.db.new before committing to
// the swap (see test/import-legacy.test.ts).
export async function commitLegacyImport(dataDir: string): Promise<void> {
  const oldDbPath = join(dataDir, "cortex.db");
  const newDbPath = join(dataDir, "cortex.db.new");
  await rename(oldDbPath, `${oldDbPath}.pre-import.bak`);
  await rename(newDbPath, oldDbPath);
}

// Read-only verification that the vault decrypts and every key is present — never re-encrypts.
// crypto.ts is byte-identical between the old and rewrite branches (confirmed by diff before
// writing this importer), so there is no format to migrate; rewriting the user's only copy of
// unrecoverable secrets to satisfy the checkpoint wording would be pure downside for zero benefit.
export async function verifyLegacyVault(dataDir: string, password: string): Promise<string[]> {
  const vaultPath = join(dataDir, "vault.json.enc");
  if (!existsSync(vaultPath)) return [];
  const blob = await readFile(vaultPath);
  const secrets = decrypt(blob, password);
  return Object.keys(secrets);
}

if (import.meta.main) {
  const dataDir = process.argv[2];
  if (!dataDir) {
    console.error("Usage: bun run app/src/db/import-legacy.ts <data-dir>");
    process.exit(1);
  }
  const summary = importLegacyDataDir(dataDir);
  const vaultKeys = process.env.CORTEX_VAULT_PASSWORD
    ? await verifyLegacyVault(dataDir, process.env.CORTEX_VAULT_PASSWORD)
    : [];
  console.log(JSON.stringify({ ...summary, vaultKeys }, null, 2));
  console.log(
    "\ncortex.db.new written — inspect it, then call commitLegacyImport(dataDir) (or rename " +
      "cortex.db.new -> cortex.db yourself, keeping a copy of the original) to finish the cutover."
  );
}
