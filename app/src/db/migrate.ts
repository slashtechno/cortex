import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Anchored to this file (app/src/db/migrate.ts), so the paths hold locally and in the Docker image.
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const DBMATE_BIN = join(REPO_ROOT, "node_modules/.bin/dbmate");
export const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "migrations");

// Runs the dbmate binary the operator would use from the CLI. `up` applies pending migrations and
// no-ops when current, so it is safe on every boot; `down` rolls back the latest one.
export function runMigrations(dbPath: string, command: "up" | "down" = "up"): void {
  const proc = Bun.spawnSync([DBMATE_BIN, "--migrations-dir", MIGRATIONS_DIR, "--no-dump-schema", command], {
    env: { ...process.env, DATABASE_URL: `sqlite:${dbPath}` },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (!proc.success) {
    throw new Error(`dbmate ${command} failed: ${proc.stderr.toString() || proc.stdout.toString()}`);
  }
}
