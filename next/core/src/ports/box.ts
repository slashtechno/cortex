// The box port: files, commands and listening ports in the one container that holds the workspace.
import type { BoxErrorCode, BoxHealth, ExecRequest, ExecResult, FsRequest, FsResponse, Listener } from "@cortex/shared";

export class BoxError extends Error {
  constructor(
    readonly code: BoxErrorCode | "unreachable",
    message: string,
  ) {
    super(message);
  }
}

export interface Box {
  /** Runs a command; aborting `signal` kills its process group. */
  exec(req: ExecRequest, o: { signal: AbortSignal; onOutput?: (text: string) => void }): Promise<ExecResult>;
  fs<R extends FsRequest>(req: R, signal?: AbortSignal): Promise<FsResponse[R["op"]]>;
  listeners(): Promise<Listener[]>;
  health(): Promise<BoxHealth>;
}
