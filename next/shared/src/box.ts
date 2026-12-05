// The box protocol: what core sends the box daemon over HTTP and what comes back. Paths are relative to the box root.

/** The row that owns a process; the box tags the process group with it so the reconciler can find it. */
export type Owner = { projectId: string; taskId: string };

export type ExecRequest = {
  /** Correlates the process with a `tool.started` event. */
  id: string;
  command: string;
  cwd: string;
  owner: Owner;
  env?: Record<string, string>;
  timeoutSec?: number;
  /** Bytes of output returned in `result`; the rest is only in the spill file. */
  keepBytes?: number;
  /** Where the full output is written when it is longer than `keepBytes`. */
  spillPath?: string;
};

/** Server-sent events on POST /exec: `out` while running, then exactly one `result`. */
export type ExecOut = { text: string };
export type ExecResult = {
  exitCode: number | null;
  timedOut: boolean;
  /** The output's tail, at most `keepBytes`. */
  output: string;
  totalBytes: number;
  /** Set when output went past `keepBytes` and the full text is in this file. */
  spilled?: string;
};

export type FileEntry = { name: string; type: "file" | "dir" | "link" | "other"; size: number; mtime: number };

export type FsRequest =
  | { op: "list"; cwd: string; path: string }
  | { op: "stat"; cwd: string; path: string }
  | { op: "read"; cwd: string; path: string; maxBytes?: number }
  | { op: "write"; cwd: string; path: string; content: string }
  | { op: "move"; cwd: string; from: string; to: string }
  | { op: "remove"; cwd: string; path: string };

export type FsResponse = {
  list: { path: string; entries: FileEntry[] };
  stat: FileEntry & { path: string };
  read: { path: string; text: string; size: number; truncated: boolean; binary: boolean };
  write: { path: string; size: number; created: boolean };
  move: { from: string; to: string };
  remove: { path: string; removed: boolean };
};

export type FsOp = FsRequest["op"];

export type BoxErrorCode = "not_found" | "exists" | "is_directory" | "not_directory" | "outside_root" | "invalid" | "no_space" | "permission_denied" | "unknown";

/** Every failed box call answers with this body. */
export type BoxFailure = { error: { code: BoxErrorCode; message: string } };

export type Listener = { port: number; address: string; pid: number | null; owner: Owner | null };

export type BoxHealth = { ok: true; root: string; version: string };
