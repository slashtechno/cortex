// Every CORTEX_*_PATH env var is set to an explicit absolute path in Dockerfile.app, so this only
// matters for local dev / tests run outside Docker. A bare relative literal like "data/cortex.db"
// resolves against whatever the process's CWD happens to be at the moment — run `bun test` (or
// `bun run`) from app/ instead of the repo root and every unset path silently points at a
// different, unrelated data/ directory instead of erroring, with nothing to reveal the mismatch.
// Anchoring to this file's own location (same trick db/migrate.ts's REPO_ROOT already uses) makes
// the default CWD-invariant instead: wrong invocation directory, same result, every time.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

export function repoPath(...segments: string[]): string {
  return join(REPO_ROOT, ...segments);
}

// Same REPO_ROOT determinism that makes repoPath() CWD-invariant also means an unset
// CORTEX_*_PATH env var reliably resolves to the real data/ dir, test run or not — bun
// sets NODE_ENV=test for every `bun test` regardless of invocation directory, so that's
// the one signal that's reliable even when bunfig.toml's preload (test/setup.ts, which
// normally sets these env vars) fails to load. Route each unset path to a private,
// per-process scratch dir instead of guessing which real path is "probably fine" to hit.
let ephemeralTestDir: string | undefined;

export function dataPath(envVar: string, ...relSegments: string[]): string {
  const fromEnv = process.env[envVar];
  if (fromEnv) return fromEnv;
  if (process.env.NODE_ENV === "test") {
    ephemeralTestDir ??= mkdtempSync(join(tmpdir(), "cortex-test-"));
    return join(ephemeralTestDir, ...relSegments);
  }
  return repoPath("data", ...relSegments);
}
