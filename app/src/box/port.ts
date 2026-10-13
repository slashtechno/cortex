// The box is the one container where the agent's files live and its commands run. Cortex core talks to it
// through this port; box/http.ts is the implementation over the box daemon.

export type BoxErrorCode =
  | "aborted" | "not_found" | "permission_denied" | "not_directory" | "is_directory" | "invalid" | "too_large" | "timeout" | "unavailable" | "unknown";

export class BoxError extends Error {
  constructor(
    readonly code: BoxErrorCode,
    message: string,
    readonly path?: string
  ) {
    super(message);
    this.name = "BoxError";
  }
}

export interface BoxFileInfo {
  name: string;
  path: string;
  kind: "file" | "directory" | "symlink";
  size: number;
  mtimeMs: number;
}

export interface BoxExecOptions {
  cwd: string;
  // Added to the box's own environment for this one command.
  env?: Record<string, string>;
  timeoutSec?: number;
  signal?: AbortSignal;
  onOutput?: (text: string) => void;
}

// Every method may throw BoxError. `cwd` resolves relative paths and `~`.
export interface BoxFs {
  readonly cwd: string;
  absolutePath(path: string): Promise<string>;
  joinPath(parts: string[]): Promise<string>;
  readTextFile(path: string): Promise<string>;
  readTextLines(path: string, opts?: { maxLines?: number }): Promise<string[]>;
  readBinaryFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, content: string | Uint8Array): Promise<void>;
  appendFile(path: string, content: string | Uint8Array): Promise<void>;
  truncateFile(path: string, size: number): Promise<void>;
  flushFile(path: string): Promise<void>;
  // File bodies stream instead of riding the JSON calls, so neither side holds a whole file.
  // writeStream replaces `path` only when the body arrived whole, and throws too_large past `maxBytes`.
  writeStream(path: string, body: ReadableStream<Uint8Array>, opts: { maxBytes: number }): Promise<{ size: number }>;
  readStream(path: string): Promise<{ body: ReadableStream<Uint8Array>; size: number }>;
  renameFile(from: string, to: string): Promise<void>;
  fileInfo(path: string): Promise<BoxFileInfo>;
  listDir(path: string): Promise<BoxFileInfo[]>;
  canonicalPath(path: string): Promise<string>;
  exists(path: string): Promise<boolean>;
  createDir(path: string, opts?: { recursive?: boolean }): Promise<void>;
  remove(path: string, opts?: { recursive?: boolean; force?: boolean }): Promise<void>;
  createTempDir(prefix?: string): Promise<string>;
  createTempFile(opts?: { prefix?: string; suffix?: string }): Promise<string>;
}

export interface BoxServiceInfo {
  slug: string;
  running: boolean;
  startedAt: number;
  // Set once the process has ended.
  exitCode: number | null;
}

// Long-running processes (hosted apps), named by slug. The box starts, stops and reports; the caller decides what should run.
export interface BoxServices {
  start(service: { slug: string; command: string; cwd: string; logPath: string }): Promise<void>;
  stop(slug: string): Promise<void>;
  list(): Promise<BoxServiceInfo[]>;
  log(logPath: string, lines?: number): Promise<string>;
}

export interface Box {
  readonly services: BoxServices;
  fs(cwd: string, signal?: AbortSignal): BoxFs;
  exec(command: string, opts: BoxExecOptions): Promise<{ exitCode: number }>;
}

const WORKSPACE = "/workspace";
