import { mkdir } from "node:fs/promises";
import { join, posix } from "node:path";
import { dataPath } from "../config/paths.ts";
import { crossSessionEnabled } from "../config/load.ts";
import { getSession } from "../db/sessions.ts";
import { confineToDir } from "../lib/confine.ts";

// The cortex_ts_workspace volume as `app` sees it. Each sandbox gets only its own `sessions/<key>`, at
// /workspace, and `shared`, at /workspace/shared; the volume root is never mounted into a sandbox.
export const WORKSPACE_ROOT = dataPath("workspace");
export const SESSIONS_ROOT = join(WORKSPACE_ROOT, "sessions");
export const SHARED_PATH = join(WORKSPACE_ROOT, "shared");
export const SHARED_DIR = "shared";

// A scheduled run is a new session each time, so a job's runs share one workspace named for the job.
// The key is a directory name and a docker subpath, so it is validated before any path is built.
export function workspaceKey(sessionId: string): string {
  const jobId = getSession(sessionId)?.jobId;
  const key = jobId ? `job-${jobId}` : sessionId;
  if (!/^[A-Za-z0-9_-]+$/.test(key)) throw new Error(`Invalid workspace key "${key}"`);
  return key;
}

export const workspaceDir = (sessionId: string) => join(SESSIONS_ROOT, workspaceKey(sessionId));

// The directories a sandbox mounts must exist before it starts: docker rejects a missing volume subpath.
// `shared` inside the workspace is the mount point, created here so it lists like any other folder.
export async function ensureWorkspace(sessionId: string): Promise<string> {
  const dir = workspaceDir(sessionId);
  await mkdir(SHARED_PATH, { recursive: true });
  await mkdir(join(dir, SHARED_DIR), { recursive: true });
  return dir;
}

// Paths are untrusted and the sandbox can plant symlinks here, so confinement follows real locations.
// `/workspace/x`, `x` and `/x` are this session's `x`; `shared/...` (also `/shared/...`) is the shared folder,
// or an ordinary folder of this workspace when cross-session access is off (the sandbox then has no shared mount).
export async function resolveInWorkspace(sessionId: string, path: string): Promise<string> {
  const dir = await ensureWorkspace(sessionId);
  const rel = posix.normalize(path.replace(/^\/workspace(?=\/|$)/, "").replace(/^\/+/, "") || ".");
  const [first, ...rest] = rel.split("/");
  if (first === SHARED_DIR && (await crossSessionEnabled())) return confineToDir(SHARED_PATH, rest.join("/"), "the shared folder");
  return confineToDir(dir, rel, "the workspace");
}
