// The box is the one container where the agent's files live and its commands run. Cortex core talks to it
// through this port; box/http.ts is the implementation over the box daemon.

export type BoxErrorCode =
  | "aborted" | "not_found" | "permission_denied" | "not_directory" | "is_directory" | "invalid" | "timeout" | "unavailable" | "unknown";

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

export interface Box {
  fs(cwd: string, signal?: AbortSignal): BoxFs;
  exec(command: string, opts: BoxExecOptions): Promise<{ exitCode: number }>;
}

export const WORKSPACE = "/workspace";
