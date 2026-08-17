// Every CORTEX_*_PATH env var is set to an explicit absolute path in Dockerfile.app, so this only
// matters for local dev / tests run outside Docker. A bare relative literal like "data/cortex.db"
// resolves against whatever the process's CWD happens to be at the moment — run `bun test` (or
// `bun run`) from app/ instead of the repo root and every unset path silently points at a
// different, unrelated data/ directory instead of erroring, with nothing to reveal the mismatch.
// Anchoring to this file's own location (same trick db/migrate.ts's REPO_ROOT already uses) makes
// the default CWD-invariant instead: wrong invocation directory, same result, every time.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

export function repoPath(...segments: string[]): string {
  return join(REPO_ROOT, ...segments);
}
