// One error type for every box call, mapped from errno codes so callers get a stable `code`.
import type { BoxErrorCode, BoxFailure } from "@cortex/shared";

export class BoxError extends Error {
  constructor(
    readonly code: BoxErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** Worded here, since the system's own message carries the path on this machine. */
const ERRNO: Record<string, [BoxErrorCode, string]> = {
  ENOENT: ["not_found", "No such file or folder"],
  EEXIST: ["exists", "Something with that name already exists"],
  ENOTEMPTY: ["exists", "A folder with that name already exists"],
  EISDIR: ["is_directory", "That is a folder"],
  ENOTDIR: ["not_directory", "A file is in the path where a folder should be"],
  ENOSPC: ["no_space", "The disk is full"],
  EACCES: ["permission_denied", "Permission denied"],
  EPERM: ["permission_denied", "Permission denied"],
};

export function toFailure(e: unknown): { status: number; body: BoxFailure } {
  const text = e instanceof Error ? e.message : String(e);
  const [code, message]: [BoxErrorCode, string] = e instanceof BoxError ? [e.code, text] : (ERRNO[(e as { code?: string }).code ?? ""] ?? ["unknown", text]);
  const status = code === "not_found" ? 404 : code === "invalid" || code === "outside_root" ? 400 : code === "no_space" ? 507 : code === "unknown" ? 500 : 409;
  return { status, body: { error: { code, message } } };
}
