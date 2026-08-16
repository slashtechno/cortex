import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Fixed, deployment-invariant given this file's own location — always three
// directories below the workspace root (app/src/db/migrate.ts), so this
// resolves correctly both locally (bun workspace root) and in the Docker
// image (same relative layout, see Dockerfile.app), without hardcoding /repo.
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const DBMATE_BIN = join(REPO_ROOT, "node_modules/.bin/dbmate");
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "migrations");

// Runs the same dbmate binary a human would from the CLI (see OPERATIONS.md)
// — no ORM, no hand-tracked "does this column exist yet" checks (that's what
// used to live here, one per column ever added). Each migration file is
// plain SQL with a `-- migrate:up` section; dbmate tracks which have already
// applied in its own schema_migrations table and no-ops the rest, so this
// is safe to call on every boot.
export function runMigrations(dbPath: string): void {
  const proc = Bun.spawnSync([DBMATE_BIN, "--migrations-dir", MIGRATIONS_DIR, "--no-dump-schema", "up"], {
    env: { ...process.env, DATABASE_URL: `sqlite:${dbPath}` },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (!proc.success) {
    throw new Error(`dbmate migrate failed: ${proc.stderr.toString() || proc.stdout.toString()}`);
  }
}
