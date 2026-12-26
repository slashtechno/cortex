// The box protocol: what core sends the box daemon over HTTP and what comes back. Paths are relative to the box root.
import type { LinePage, LinePageOptions } from "./lines.ts";

/** The rows that own a process; the box tags the process with them so the reconciler can find it. An app outlives its task, so its processes name only the app, as `jobId`. */
export type Owner = { taskId?: string; jobId?: string };

/** The row a process goes with: its task, or for an app the app. */
export const ownerId = (o: Owner) => o.taskId ?? o.jobId ?? "";

export type ExecRequest = {
  /** Correlates the process with a `tool.started` event, and names its job if it is promoted. */
  id: string;
  command: string;
  cwd: string;
  owner: Owner;
  env?: Record<string, string>;
  timeoutSec?: number;
  /** Bytes of output returned in `result`; the rest is only in the spill file. */
  keepBytes: number;
  /** Where the full output is copied when it is longer than `keepBytes`. */
  spillPath?: string;
  /** Still running after this long: the command keeps running as a background job and the call returns. */
  promoteAfterMs?: number;
  /** A folder, relative to `cwd`, whose files are compared before and after. */
  scan?: string;
};

/** Server-sent events on POST /exec: `out` ({ text }) while running, then exactly one `result`. */
export type ExecResult = {
  exitCode: number | null;
  timedOut: boolean;
  /** The output's tail, at most `keepBytes`. */
  output: string;
  totalBytes: number;
  /** Set when output went past `keepBytes` and the full text is in this file. */
  spilled?: string;
  /** The command is still running as background job `id`. */
  promoted?: boolean;
  /** Files under `scan` that were created, changed or removed, relative to the root. */
  filesChanged?: string[];
};

export type JobStart = { id: string; command: string; cwd: string; owner: Owner; env?: Record<string, string>; timeoutSec?: number };

/** A job as the box sees it. `exitCode` is null while running, and when the process died without writing one. */
export type BoxJob = { id: string; owner: Owner; command: string; pid: number; startedAt: number; running: boolean; exitCode: number | null; logBytes: number };

export type JobLog = { text: string; from: number; next: number; size: number };

/** A process group the box started, or (on Linux) any process carrying an owner tag. */
export type Proc = { pid: number; pgid: number; owner: Owner };

/** What a write does when its name is taken; `number` takes the first free one beside it. */
export const ON_EXISTS = ["refuse", "replace", "number"] as const;
export type OnExists = (typeof ON_EXISTS)[number];

export type FileEntry = { name: string; type: "file" | "dir" | "link" | "other"; size: number; mtime: number };

export type TrashEntry = { id: string; path: string; name: string; type: FileEntry["type"]; size: number; trashedAt: number };

export type FsRequest =
  | { op: "list"; cwd: string; path: string }
  | { op: "stat"; cwd: string; path: string }
  | { op: "read"; cwd: string; path: string; maxBytes?: number }
  /** One page of a text file's lines, from line `offset`; the file is streamed, whatever its size. */
  | ({ op: "lines"; cwd: string; path: string } & LinePageOptions)
  | { op: "write"; cwd: string; path: string; content: string }
  | { op: "move"; cwd: string; from: string; to: string }
  /** Copies a file or a folder with everything in it; refused when `to` exists. */
  | { op: "copy"; cwd: string; from: string; to: string }
  | { op: "mkdir"; cwd: string; path: string }
  /** Total size and file count under these folders; one that does not exist counts as nothing. */
  | { op: "usage"; cwd: string; paths: string[] }
  /** Moves a path into `.trash/<date>/`, recording where it came from. */
  | { op: "trash"; cwd: string; path: string }
  | { op: "trashList" }
  /** Back to `to`, or where it came from; numbered when that name is taken. */
  | { op: "restore"; id: string; to?: string }
  /** Removes one entry, entries trashed before `before`, or (with neither) all of Trash. */
  | { op: "emptyTrash"; id?: string; before?: number };

export type FsResponse = {
  list: { path: string; entries: FileEntry[] };
  stat: FileEntry & { path: string };
  read: { path: string; text: string; size: number; mtime: number; truncated: boolean; binary: boolean };
  lines: LinePage & { path: string; size: number; binary: boolean };
  write: { path: string; size: number; created: boolean };
  move: { from: string; to: string };
  copy: { from: string; to: string };
  mkdir: { path: string };
  usage: { bytes: number; files: number };
  trash: TrashEntry;
  trashList: { entries: TrashEntry[]; bytes: number };
  restore: { path: string };
  emptyTrash: { removed: number };
};

/** The largest request body core and the box accept: the ceiling of `uploadMb` in Settings, Limits, which core checks as the bytes arrive. */
export const MAX_UPLOAD_BYTES = 10 * 1024 ** 3;

export type BoxErrorCode = "not_found" | "exists" | "is_directory" | "not_directory" | "outside_root" | "invalid" | "no_space" | "permission_denied" | "unknown";

/** Every failed box call answers with this body. */
export type BoxFailure = { error: { code: BoxErrorCode; message: string } };

/** An address nothing outside the box can open. */
export const loopback = (address: string) => address.startsWith("127.") || address === "[::1]";

export type Listener = { port: number; address: string; pid: number | null; owner: Owner | null };

/** Whether an app can be opened: it listens on its port, and not only on localhost. Null when the box cannot tell. */
export const answers = (listeners: Listener[] | null, app: { id: string; port: number | null }): boolean | null =>
  listeners?.some((l) => l.port === app.port && (!l.owner || l.owner.jobId === app.id) && !loopback(l.address)) ?? null;

export type BoxHealth = { ok: true };

/** The workspace volume, from statfs of the box root. */
export type BoxUsage = { total: number; used: number; free: number };
