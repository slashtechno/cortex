import { afterAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MIGRATIONS_DIR, runMigrations } from "../../src/db/migrate.ts";

const dir = await mkdtemp(join(tmpdir(), "cortex-migrate-test-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

function objects(dbPath: string): string[] {
  const db = new Database(dbPath, { readonly: true });
  try {
    return db
      .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name != 'schema_migrations' ORDER BY name")
      .all()
      .map((r) => r.name);
  } finally {
    db.close();
  }
}

test("every migration runs up, down and up again", () => {
  const path = join(dir, "roundtrip.db");
  const count = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).length;

  runMigrations(path, "up");
  const upObjects = objects(path);
  expect(upObjects).toContain("sessions");
  expect(upObjects).toContain("idx_events_type");

  for (let i = 0; i < count; i++) runMigrations(path, "down");
  expect(objects(path)).toEqual([]);

  runMigrations(path, "up");
  expect(objects(path)).toEqual(upObjects);
});
