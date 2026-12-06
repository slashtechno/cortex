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

const ERRNO: Record<string, BoxErrorCode> = {
  ENOENT: "not_found",
  EEXIST: "exists",
  ENOTEMPTY: "exists",
  EISDIR: "is_directory",
  ENOTDIR: "not_directory",
  ENOSPC: "no_space",
  EACCES: "permission_denied",
  EPERM: "permission_denied",
};

export function toFailure(e: unknown): { status: number; body: BoxFailure } {
  const code: BoxErrorCode = e instanceof BoxError ? e.code : (ERRNO[(e as { code?: string }).code ?? ""] ?? "unknown");
  const message = e instanceof Error ? e.message : String(e);
  const status = code === "not_found" ? 404 : code === "invalid" || code === "outside_root" ? 400 : code === "no_space" ? 507 : code === "unknown" ? 500 : 409;
  return { status, body: { error: { code, message } } };
}
