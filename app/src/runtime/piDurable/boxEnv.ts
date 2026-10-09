// The box as pi-durable's ExecutionEnv, so its read, write and edit tools act on the box's files.
import {
  LineScanner, err, ExecutionError, FileError, ok,
  type BinaryReader, type DirReader, type ExecutionEnv, type FileErrorCode, type FileInfo, type FileWatcher, type Result,
  type ShellExecOptions, type ShellExecResult, type TextLineReader, type WatchChange, type WatchTarget,
} from "@earendil-works/pi-durable/env";
import type { Context } from "@earendil-works/chord";
import { BoxError, type Box } from "../../box/port.ts";

const FILE_CODES = new Set<FileErrorCode>(["aborted", "not_found", "permission_denied", "not_directory", "is_directory", "invalid", "not_supported", "unknown"]);

function toFileError(e: unknown, path?: string): FileError {
  if (e instanceof BoxError) {
    const code = FILE_CODES.has(e.code as FileErrorCode) ? (e.code as FileErrorCode) : "unknown";
    return new FileError(code, e.message, e.path ?? path, e);
  }
  const cause = e instanceof Error ? e : new Error(String(e));
  return new FileError("unknown", cause.message, path, cause);
}

// Lines keep track of whether a newline ended them, as the tools' line reader contract requires.
function splitLines(text: string): { text: string; terminated: boolean }[] {
  const lines: { text: string; terminated: boolean }[] = [];
  let start = 0;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", start)) {
    lines.push({ text: text.slice(start, i), terminated: true });
    start = i + 1;
  }
  if (start < text.length) lines.push({ text: text.slice(start), terminated: false });
  return lines;
}

// A file opened for positional reads is held in memory, so very large files are refused.
const MAX_OPEN_BYTES = 64 * 1024 * 1024;

const shellQuote = (arg: string) => `'${arg.replace(/'/g, `'\\''`)}'`;

export class BoxExecutionEnv implements ExecutionEnv {
  // Every call sees the one box, so equal ids see the same files.
  readonly id = "cortex-box";

  constructor(
    private readonly box: Box,
    public cwd: string
  ) {}

  private fs(context: Context) {
    return this.box.fs(this.cwd, context.abortSignal);
  }

  private async wrap<T>(path: string | undefined, context: Context, op: (fs: ReturnType<BoxExecutionEnv["fs"]>) => Promise<T>): Promise<Result<T, FileError>> {
    try {
      return ok(await op(this.fs(context)));
    } catch (e) {
      return err(toFileError(e, path));
    }
  }

  absolutePath(path: string, context: Context) { return this.wrap(path, context, (fs) => fs.absolutePath(path)); }
  joinPath(parts: string[], context: Context) { return this.wrap(undefined, context, (fs) => fs.joinPath(parts)); }
  readTextFile(path: string, context: Context) { return this.wrap(path, context, (fs) => fs.readTextFile(path)); }
  readTextLines(path: string, options: { maxLines?: number } | undefined, context: Context) { return this.wrap(path, context, (fs) => fs.readTextLines(path, options)); }
  readBinaryFile(path: string, context: Context) { return this.wrap(path, context, (fs) => fs.readBinaryFile(path)); }
  writeFile(path: string, content: string | Uint8Array, context: Context) { return this.wrap(path, context, (fs) => fs.writeFile(path, content)); }
  appendFile(path: string, content: string | Uint8Array, context: Context) { return this.wrap(path, context, (fs) => fs.appendFile(path, content)); }
  truncateFile(path: string, size: number, context: Context) { return this.wrap(path, context, (fs) => fs.truncateFile(path, size)); }
  flushFile(path: string, context: Context) { return this.wrap(path, context, (fs) => fs.flushFile(path)); }
  renameFile(from: string, to: string, context: Context) { return this.wrap(from, context, (fs) => fs.renameFile(from, to)); }
  fileInfo(path: string, context: Context) { return this.wrap<FileInfo>(path, context, (fs) => fs.fileInfo(path)); }
  listDir(path: string, context: Context) { return this.wrap<FileInfo[]>(path, context, (fs) => fs.listDir(path)); }
  canonicalPath(path: string, context: Context) { return this.wrap(path, context, (fs) => fs.canonicalPath(path)); }
  exists(path: string, context: Context) { return this.wrap(path, context, (fs) => fs.exists(path)); }
  createDir(path: string, options: { recursive?: boolean } | undefined, context: Context) { return this.wrap(path, context, (fs) => fs.createDir(path, options)); }
  remove(path: string, options: { recursive?: boolean; force?: boolean } | undefined, context: Context) { return this.wrap(path, context, (fs) => fs.remove(path, options)); }
  createTempDir(prefix: string | undefined, context: Context) { return this.wrap(undefined, context, (fs) => fs.createTempDir(prefix)); }
  createTempFile(options: { prefix?: string; suffix?: string } | undefined, context: Context) { return this.wrap(undefined, context, (fs) => fs.createTempFile(options)); }

  async openTextLineReader(path: string, context: Context): Promise<Result<TextLineReader, FileError>> {
    const read = await this.readTextFile(path, context);
    if (!read.ok) return err(read.error);
    const lines = splitLines(read.value);
    let next = 0;
    return ok({
      readLine: async () => ok(next < lines.length ? lines[next++]! : undefined),
      close: async () => {},
    });
  }

  async openBinaryReader(path: string, options: { noFollow?: boolean } | undefined, context: Context): Promise<Result<BinaryReader, FileError>> {
    const info = await this.fileInfo(path, context);
    if (!info.ok) return err(info.error);
    if (info.value.kind === "directory") return err(new FileError("is_directory", "Is a directory", path));
    if (info.value.kind === "symlink" && options?.noFollow) return err(new FileError("invalid", "Is a symbolic link", path));
    if (info.value.size > MAX_OPEN_BYTES) return err(new FileError("invalid", `File is larger than ${MAX_OPEN_BYTES / 1024 / 1024} MB`, path));
    const bytes = await this.readBinaryFile(path, context);
    if (!bytes.ok) return err(bytes.error);
    const data = bytes.value;
    return ok({
      info: async () => ok(info.value),
      read: async (offset: number, length: number) => ok(data.slice(offset, offset + length)),
      scanLines: async ({ startLine, endLine }: { startLine: number; endLine?: number }) => {
        const scanner = new LineScanner(startLine, endLine);
        scanner.push(data);
        return ok(scanner.finish());
      },
      close: async () => {},
    });
  }

  async openDirReader(path: string, context: Context): Promise<Result<DirReader, FileError>> {
    const listing = await this.listDir(path, context);
    if (!listing.ok) return err(listing.error);
    let next = 0;
    return ok({
      next: async (maxEntries: number) => {
        const entries = listing.value.slice(next, next + maxEntries);
        next += entries.length;
        return ok({ entries, done: next >= listing.value.length });
      },
      close: async () => {},
    });
  }

  // The agent's tools never watch; hosts that load resources from the box would need a daemon-side watcher.
  async watch(_targets: readonly WatchTarget[], _onChange: (change: WatchChange) => void): Promise<Result<FileWatcher, FileError>> {
    return err(new FileError("not_supported", "Watching files in the box is not supported"));
  }

  async exec(command: string | readonly string[], options: ShellExecOptions | undefined, context: Context): Promise<Result<ShellExecResult, ExecutionError>> {
    try {
      const line = typeof command === "string" ? command : command.map(shellQuote).join(" ");
      const r = await this.box.exec(line, {
        cwd: options?.cwd ?? this.cwd,
        env: options?.env,
        timeoutSec: options?.timeout,
        signal: context.abortSignal,
        onOutput: options?.onOutput ? (text) => options.onOutput!(text, context, { stream: "stdout" }) : undefined,
      });
      return ok({ exitCode: r.exitCode });
    } catch (e) {
      if (e instanceof BoxError) {
        const code = e.code === "aborted" || e.code === "timeout" ? e.code : "spawn_error";
        return err(new ExecutionError(code, e.message, e));
      }
      return err(new ExecutionError("unknown", e instanceof Error ? e.message : String(e)));
    }
  }

  async cleanup(): Promise<void> {}
}
