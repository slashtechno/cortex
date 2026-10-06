// Merging the skill secret lists must not take a secret away from an approved skill: the optional ones join the single list.
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { MIGRATIONS_DIR } from "../../src/db/migrate.ts";

const file = readFileSync(`${MIGRATIONS_DIR}/20261007120000_merge_skill_secret_lists.sql`, "utf-8");
const up = file.split("-- migrate:down")[0]!.replace("-- migrate:up", "");
const down = file.split("-- migrate:down")[1]!;

function oldShapedDb() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE skills (name TEXT PRIMARY KEY, required_secrets TEXT NOT NULL DEFAULT '[]', optional_secrets TEXT NOT NULL DEFAULT '[]')`);
  db.query("INSERT INTO skills VALUES (?, ?, ?)").run("both", '["A","B"]', '["C","B"]');
  db.query("INSERT INTO skills VALUES (?, ?, ?)").run("optional-only", "[]", '["URL"]');
  db.query("INSERT INTO skills VALUES (?, ?, ?)").run("required-only", '["K"]', "[]");
  db.query("INSERT INTO skills VALUES (?, ?, ?)").run("none", "[]", "[]");
  return db;
}
const secretsOf = (db: Database, name: string) => JSON.parse(db.query<{ secrets: string }, [string]>("SELECT secrets FROM skills WHERE name = ?").get(name)!.secrets).sort();

test("every secret an approved skill could read before is still declared afterwards, without duplicates", () => {
  const db = oldShapedDb();
  db.exec(up);
  expect(secretsOf(db, "both")).toEqual(["A", "B", "C"]);
  expect(secretsOf(db, "optional-only")).toEqual(["URL"]);
  expect(secretsOf(db, "required-only")).toEqual(["K"]);
  expect(secretsOf(db, "none")).toEqual([]);
});

test("the optional column is gone, and the migration reverses to the old shape", () => {
  const db = oldShapedDb();
  db.exec(up);
  expect(db.query<{ name: string }, []>("SELECT name FROM pragma_table_info('skills')").all().map((c) => c.name)).toEqual(["name", "secrets"]);
  db.exec(down);
  expect(db.query<{ name: string }, []>("SELECT name FROM pragma_table_info('skills')").all().map((c) => c.name)).toEqual(["name", "required_secrets", "optional_secrets"]);
});
