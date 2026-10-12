import { Database, type Statement } from "bun:sqlite";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { ConversationBusy } from "../port.ts";
import { SqliteStorage, type SqliteDatabase, type SqliteExecutor, type SqliteValue } from "@earendil-works/pi-durable/storage/sqlite";

const ignore = () => {};

// Runs operations in call order; an async one holds the queue until it settles.
class SerialQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private pending = 0;

  run<T>(op: () => T): Promise<T> {
    if (this.pending > 0) return this.enqueue(op);
    try {
      return Promise.resolve(op());
    } catch (e) {
      return Promise.reject(e);
    }
  }

  runAsync<T>(op: () => Promise<T>): Promise<T> {
    if (this.pending > 0) return this.enqueue(op);
    this.pending++;
    const { promise: barrier, resolve } = Promise.withResolvers<void>();
    this.tail = barrier;
    let started: Promise<T>;
    try {
      started = op();
    } catch (e) {
      started = Promise.reject(e);
    }
    return started.finally(() => {
      this.pending--;
      resolve();
    });
  }

  private enqueue<T>(op: () => T | Promise<T>): Promise<T> {
    this.pending++;
    const settled = this.tail.then(op).finally(() => {
      this.pending--;
    });
    this.tail = settled.then(ignore, ignore);
    return settled;
  }
}

abstract class Executor implements SqliteExecutor {
  constructor(
    protected readonly db: Database,
    protected readonly statements: Map<string, Statement>,
  ) {}

  protected abstract runOp<T>(op: () => T): Promise<T>;

  exec(sql: string) {
    return this.runOp(() => {
      this.db.exec(sql);
    });
  }
  run(sql: string, ...params: SqliteValue[]) {
    return this.runOp(() => {
      this.stmt(sql).run(...(params as never[]));
    });
  }
  get<T extends object>(sql: string, ...params: SqliteValue[]) {
    return this.runOp(() => (this.stmt(sql).get(...(params as never[])) ?? undefined) as T | undefined);
  }
  all<T extends object>(sql: string, ...params: SqliteValue[]) {
    return this.runOp(() => this.stmt(sql).all(...(params as never[])) as T[]);
  }
  private stmt(sql: string) {
    let s = this.statements.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      this.statements.set(sql, s);
    }
    return s;
  }
}

class Tx extends Executor {
  constructor(
    db: Database,
    statements: Map<string, Statement>,
    private readonly scope: { active: boolean },
  ) {
    super(db, statements);
  }
  protected async runOp<T>(op: () => T): Promise<T> {
    if (!this.scope.active) throw new Error("SQLite transaction handle is no longer active");
    return op();
  }
}

/** `SqliteDatabase` over `bun:sqlite` (Pi Durable only ships a `node:sqlite` adapter). */
class BunSqliteDatabase extends Executor implements SqliteDatabase {
  private readonly access = new SerialQueue();
  private closed = false;

  constructor(db: Database) {
    super(db, new Map());
  }

  transaction<T>(callback: (tx: SqliteExecutor) => Promise<T>): Promise<T> {
    return this.access.runAsync(async () => {
      this.db.exec("BEGIN IMMEDIATE");
      const scope = { active: true };
      try {
        const result = await callback(new Tx(this.db, this.statements, scope));
        scope.active = false;
        this.db.exec("COMMIT");
        return result;
      } catch (error) {
        scope.active = false;
        try {
          this.db.exec("ROLLBACK");
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], "SQLite transaction failed and rollback failed");
        }
        throw error;
      }
    });
  }

  close() {
    return this.access.run(() => {
      if (this.closed) return;
      this.closed = true;
      this.statements.clear();
      try {
        this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } finally {
        this.db.close();
      }
    });
  }

  protected runOp<T>(op: () => T) {
    return this.access.run(op);
  }
}

async function openBunSqliteDatabase(path: string) {
  if (path !== ":memory:") await mkdir(dirname(path), { recursive: true });
  const adapter = new BunSqliteDatabase(new Database(path));
  try {
    await adapter.exec("PRAGMA busy_timeout = 5000");
    // DELETE, not WAL: WAL's shared-memory mmap corrupted cortex.db on Docker Desktop bind mounts (see db/client.ts).
    await adapter.exec("PRAGMA journal_mode = DELETE");
    return adapter;
  } catch (e) {
    await adapter.close().catch(ignore);
    throw e;
  }
}

// The run-store layout deleteConversation knows. Any other version refuses to delete rather than leave rows behind.
const KNOWN_SCHEMA_VERSION = 1;

// Pi Durable has no delete, so this removes a conversation's rows from its tables in one transaction. The
// run-store test lists every table so a new one that points at a conversation fails there.
async function deleteConversation(db: SqliteDatabase, id: number): Promise<void> {
  await db.transaction(async (tx) => {
    const version = (await tx.get<{ version: number }>("SELECT version FROM durable_schema"))?.version;
    if (version !== KNOWN_SCHEMA_VERSION) throw new Error(`Cannot delete from a run store with schema version ${version}`);
    // Conversations owned by this one, directly or through its tasks, go with it.
    const all = [id];
    for (const c of all) {
      const owned = await tx.all<{ id: number }>(
        "SELECT id FROM conversations WHERE owner_conversation_id = ? OR owner_task_id IN (SELECT id FROM tasks WHERE conversation_id = ?)",
        c,
        c
      );
      for (const o of owned) if (!all.includes(o.id)) all.push(o.id);
    }
    for (const c of all) {
      const unfinished = await tx.get<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE conversation_id = ? AND status != 'terminal'", c);
      if (unfinished?.n) throw new ConversationBusy();
    }
    const taskDocs = "scope_kind = 'task' AND owner_id IN (SELECT id FROM tasks WHERE conversation_id = ?)";
    const docs = `(scope_kind = 'conversation' AND owner_id = ?) OR (${taskDocs})`;
    for (const c of all) {
      for (const [table, column] of [["entries", "conversation_id"], ["tasks", "conversation_id"], ["submissions", "conversation_id"]] as const) {
        await tx.run(`DELETE FROM record_ids WHERE id IN (SELECT id FROM ${table} WHERE ${column} = ?)`, c);
      }
      await tx.run(`DELETE FROM record_ids WHERE id IN (SELECT id FROM documents WHERE ${docs})`, c, c);
      await tx.run(`DELETE FROM document_revisions WHERE document_id IN (SELECT id FROM documents WHERE ${docs})`, c, c);
      await tx.run(`DELETE FROM documents WHERE ${docs}`, c, c);
      await tx.run("DELETE FROM entries WHERE conversation_id = ?", c);
      await tx.run("DELETE FROM submissions WHERE conversation_id = ?", c);
      await tx.run("DELETE FROM tasks WHERE conversation_id = ?", c);
      await tx.run("DELETE FROM conversations WHERE id = ?", c);
      await tx.run("DELETE FROM record_ids WHERE id = ?", c);
    }
  });
}

export type RunStore = SqliteStorage & { deleteConversation(id: number): Promise<void>; vacuum(): Promise<void> };

export async function openBunSqliteStorage(path: string): Promise<RunStore> {
  const db = await openBunSqliteDatabase(path);
  return Object.assign(await SqliteStorage.open(db), { deleteConversation: (id: number) => deleteConversation(db, id),
    // Goes through the same queue as every write, so it waits for a transaction in progress.
    vacuum: () => db.exec("VACUUM"),
  });
}
