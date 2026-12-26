// The box port: files, commands, background jobs and listening ports in the one container that holds the workspace.
import { posix } from "node:path";
import type { BoxErrorCode, BoxHealth, BoxJob, JobLog, BoxUsage, ExecRequest, ExecResult, FsRequest, FsResponse, JobStart, Listener, Proc } from "@cortex/shared";

export class BoxError extends Error {
  constructor(
    readonly code: BoxErrorCode | "unreachable",
    message: string,
  ) {
    super(message);
  }
}

/** A file a tool was given, which the loop saves in the task's folder; `name` as its sender gave it. */
export type GivenFile = { name: string | null; type: string; data: Uint8Array<ArrayBuffer> };

/** What one call may hold of such files in memory; a command moves larger ones. */
export const MAX_HELD_BYTES = 50_000_000;

export interface Box {
  /** The workspace's absolute path, as commands in the box see it. */
  root: string;
  /** Runs a command; aborting `signal` before a promotion kills its process group. */
  exec(req: ExecRequest, o: { signal: AbortSignal; onOutput?: (text: string) => void }): Promise<ExecResult>;
  fs<R extends FsRequest>(req: R, signal?: AbortSignal): Promise<FsResponse[R["op"]]>;
  /** A file's bytes as a streaming body; `range` is a Range header, answered with 206 when it names one satisfiable range. */
  raw(path: string, range?: string): Promise<Response>;
  /** A folder as a zip stream. */
  zip(path: string): Promise<ReadableStream<Uint8Array>>;
  /** Writes a file from a stream; an existing file is refused unless `overwrite`. */
  put(path: string, body: ReadableStream<Uint8Array>, o: { overwrite: boolean }): Promise<{ path: string; size: number; created: boolean }>;
  startJob(req: JobStart): Promise<void>;
  /** Starts an ended job's command again under its id, appending to its log; `cwd` and `projectId`: where the owning task is now, which a move may have changed since the job started. */
  restartJob(id: string, o: { cwd?: string; projectId?: string; env?: Record<string, string> }): Promise<void>;
  jobs(): Promise<BoxJob[]>;
  jobLog(id: string, from: number, max: number): Promise<JobLog>;
  /** False when the job was not running. */
  stopJob(id: string): Promise<boolean>;
  /** Deletes the files of jobs that are no longer running. */
  forgetJobs(ids: string[]): Promise<string[]>;
  procs(): Promise<Proc[]>;
  /** Stops every process owned by one of these tasks. */
  kill(ids: string[]): Promise<number[]>;
  /** Null when the box cannot tell (development on macOS). */
  listeners(): Promise<Listener[] | null>;
  health(): Promise<BoxHealth>;
  /** The workspace volume's size and use. */
  usage(): Promise<BoxUsage>;
  /** The workspace (without skills) as a gzipped tar stream. */
  archive(): Promise<ReadableStream<Uint8Array>>;
}

/** The nth candidate for a free file name: "a/report (2).pdf"; a dotfile such as .bashrc keeps its whole name before the number. */
export const numbered = (path: string, n: number) => {
  if (n === 1) return path;
  const p = posix.parse(path);
  return posix.join(p.dir, `${p.name} (${n})${p.ext}`);
};
