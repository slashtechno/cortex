// The box port: files, commands, background jobs and listening ports in the one container that holds the workspace.
import type { BoxErrorCode, BoxHealth, BoxJob, BoxJobLog, BoxUsage, ExecRequest, ExecResult, FsRequest, FsResponse, JobStart, Listener, Proc } from "@cortex/shared";

export class BoxError extends Error {
  constructor(
    readonly code: BoxErrorCode | "unreachable",
    message: string,
  ) {
    super(message);
  }
}

export interface Box {
  /** Runs a command; aborting `signal` before a promotion kills its process group. */
  exec(req: ExecRequest, o: { signal: AbortSignal; onOutput?: (text: string) => void }): Promise<ExecResult>;
  fs<R extends FsRequest>(req: R, signal?: AbortSignal): Promise<FsResponse[R["op"]]>;
  /** A file's bytes as a streaming body. */
  raw(path: string): Promise<Response>;
  /** Writes a file from a stream; an existing file is refused unless `overwrite`. */
  put(path: string, body: ReadableStream<Uint8Array>, o: { overwrite: boolean }): Promise<{ path: string; size: number; created: boolean }>;
  startJob(req: JobStart): Promise<void>;
  /** Starts an ended job's command again under its id, appending to its log. */
  /** `cwd` and `projectId`: where the owning task is now, which a move may have changed since the job started. */
  restartJob(id: string, o: { cwd?: string; projectId?: string; env?: Record<string, string> }): Promise<void>;
  jobs(): Promise<BoxJob[]>;
  jobLog(id: string, from: number, max: number): Promise<BoxJobLog>;
  /** False when the job was not running. */
  stopJob(id: string): Promise<boolean>;
  /** Deletes the files of jobs that are no longer running. */
  forgetJobs(ids: string[]): Promise<string[]>;
  procs(): Promise<Proc[]>;
  /** Stops every process owned by one of these tasks. */
  kill(taskIds: string[]): Promise<number[]>;
  listeners(): Promise<Listener[]>;
  health(): Promise<BoxHealth>;
  /** The workspace volume's size and use. */
  usage(): Promise<BoxUsage>;
  /** The workspace (without skills) as a gzipped tar stream. */
  archive(): Promise<ReadableStream<Uint8Array>>;
}
