// The box as pi-durable's ExecutionEnv, so its read, write and edit tools act on the box's files.
import {
  err, ExecutionError, FileError, ok,
  type ExecutionEnv, type FileErrorCode, type FileInfo, type Result, type ShellExecOptions, type ShellExecResult, type TextLineReader,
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

  async exec(command: string, options: ShellExecOptions | undefined, context: Context): Promise<Result<ShellExecResult, ExecutionError>> {
    try {
      const r = await this.box.exec(command, {
        cwd: options?.cwd ?? this.cwd,
        env: options?.env,
        timeoutSec: options?.timeout,
        signal: context.abortSignal,
        onOutput: options?.onOutput ? (text) => options.onOutput!(text, context) : undefined,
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
