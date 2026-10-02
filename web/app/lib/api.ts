import { hc } from "hono/client";
import type { AppType } from "@cortex/app";

// Empty means same-origin: in production Caddy serves the SPA and proxies /api/* to `app`.
// Dev points this at `app` directly (web/.env.development), which is cross-origin, so every
// request needs `credentials: "include"` or the session cookie is not sent.
export const API_URL = import.meta.env.VITE_API_URL ?? "";

// `.api` strips the /api prefix the routes are mounted under.
export const api = hc<AppType>(API_URL, { init: { credentials: "include" } }).api;

/** URL of a file under a session's data dir. Each path segment is encoded, so `#` and `?` survive. */
export function sessionFileUrl(sessionId: string, path: string): string {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `${API_URL}/api/sessions/${sessionId}/files/${encoded}`;
}

/** WebSocket URL for an `/api/...` path, same origin unless API_URL is set. */
export function wsUrl(path: string): string {
  const base = API_URL || window.location.origin;
  return base.replace(/^http/, "ws") + path;
}

/** `{ error }` from a failed response's JSON body, or `fallback`. */
export async function extractError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    return body.error ?? fallback;
  } catch {
    return fallback;
  }
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
