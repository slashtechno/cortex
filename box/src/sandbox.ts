// Under `bun run dev` on macOS, commands run inside sandbox-exec so they cannot write the skills folder, as the read-only mount refuses in compose.
import { join } from "node:path";

const quote = (s: string) => `"${s.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** The prefix that wraps a command; empty in the container, where the mount does this. `root` must be a real path. */
export function sandboxed(root: string): string[] {
  if (process.env.BOX_IN_CONTAINER || process.platform !== "darwin") return [];
  return ["sandbox-exec", "-p", `(version 1)(allow default)(deny file-write* (subpath ${quote(join(root, "skills"))}))`];
}

/** Whether `bash` can write the skills folder here, for a startup warning. */
export const skillsWritable = () => !process.env.BOX_IN_CONTAINER && process.platform !== "darwin";
