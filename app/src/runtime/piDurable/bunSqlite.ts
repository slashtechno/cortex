import { Database, type Statement } from "bun:sqlite";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { deleteConversation } from "./deleteConversation.ts";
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

export type RunStore = SqliteStorage & { deleteConversation(id: number): Promise<void>; vacuum(): Promise<void> };

export async function openBunSqliteStorage(path: string): Promise<RunStore> {
  const db = await openBunSqliteDatabase(path);
  const storage = await SqliteStorage.open(db);
  return Object.assign(storage, {
    deleteConversation: (id: number) => deleteConversation(db, id),
    // Goes through the same queue as every write, so it waits for a transaction in progress.
    vacuum: () => db.exec("VACUUM"),
  });
}
