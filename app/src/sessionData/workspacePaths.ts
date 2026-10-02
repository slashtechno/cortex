import { dataPath } from "../config/paths.ts";
import { confineToDir } from "../lib/confine.ts";

// data/workspace: the directory shared with the exec container (global scratch space for every session).
export const WORKSPACE_PATH = dataPath("CORTEX_WORKSPACE_PATH", "workspace");

// Paths are untrusted and the sandbox can plant symlinks here, so confinement follows real locations.
export function resolveInWorkspace(path: string): Promise<string> {
  return confineToDir(WORKSPACE_PATH, path.replace(/^\/+/, ""), "the workspace");
}
