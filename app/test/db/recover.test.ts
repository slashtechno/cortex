import { afterAll, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, readdirSync, writeFileSync, openSync, writeSync, closeSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recoverIfCorrupt } from "../../src/db/recover.ts";

const dir = await mkdtemp(join(tmpdir(), "cortex-recover-test-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

let path: string;
let n = 0;
beforeEach(() => {
  path = join(dir, `db-${++n}.sqlite`);
});

function makeDb(rows: number): void {
  const db = new Database(path, { create: true });
  db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)");
  const insert = db.prepare("INSERT INTO notes (body) VALUES (?)");
  for (let i = 0; i < rows; i++) insert.run(`row ${i} ${"x".repeat(200)}`);
  db.close();
}

const backups = () => readdirSync(dir).filter((f) => f.startsWith(`db-${n}.sqlite.corrupt-backup-`));

test("a missing file is left alone", () => {
  recoverIfCorrupt(path);
  expect(existsSync(path)).toBe(false);
});

test("a healthy database is untouched and no backup is made", () => {
  makeDb(20);
  recoverIfCorrupt(path);
  expect(backups()).toEqual([]);
  expect(new Database(path, { readonly: true }).query("SELECT count(*) AS c FROM notes").get()).toEqual({ c: 20 });
});

test("a corrupted database is salvaged into a healthy file and the original is kept", () => {
  makeDb(300);
  const fd = openSync(path, "r+");
  writeSync(fd, Buffer.alloc(300, 0xff), 0, 300, 4096 * 3 + 40);
  closeSync(fd);

  recoverIfCorrupt(path);

  expect(backups()).toHaveLength(1);
  const db = new Database(path, { readonly: true });
  expect(db.query("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }]);
  const { c } = db.query<{ c: number }, []>("SELECT count(*) AS c FROM notes").get()!;
  expect(c).toBeGreaterThan(0);
  db.close();
});

test("an unreadable file is replaced by an empty path and the original is kept", () => {
  writeFileSync(path, "this is not a sqlite database".repeat(200));
  recoverIfCorrupt(path);
  expect(backups()).toHaveLength(1);
  expect(existsSync(path)).toBe(false);
});
