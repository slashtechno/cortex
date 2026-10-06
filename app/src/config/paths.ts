// Defaults are anchored to this file, not the cwd, so a run from app/ resolves the same data/ directory.
// Docker sets CORTEX_DATA_DIR explicitly, so this matters for local dev and tests.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");

export function repoPath(...segments: string[]): string {
  return join(REPO_ROOT, ...segments);
}

// Everything the app writes lives under one directory: CORTEX_DATA_DIR, or data/ beside the repo. Under
// `bun test` (NODE_ENV=test) an unset one goes to a private scratch dir instead of the real data/ directory,
// even if the test preload failed to set it.
let ephemeralTestDir: string | undefined;

export function dataPath(...relSegments: string[]): string {
  const fromEnv = process.env.CORTEX_DATA_DIR;
  if (fromEnv) return join(fromEnv, ...relSegments);
  if (process.env.NODE_ENV === "test") {
    ephemeralTestDir ??= mkdtempSync(join(tmpdir(), "cortex-test-"));
    return join(ephemeralTestDir, ...relSegments);
  }
  return repoPath("data", ...relSegments);
}
