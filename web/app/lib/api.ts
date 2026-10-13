import type { FileScope } from "@cortex/shared";

// Empty means same-origin: in production Caddy serves the SPA and proxies /api/* to `app`.
// Dev points this at `app` directly (web/.env.development), which is cross-origin, so every
// request needs `credentials: "include"` or the session cookie is not sent.
export const API_URL = import.meta.env.VITE_API_URL ?? "";

interface CallOptions {
  param?: Record<string, string>;
  query?: Record<string, string | undefined>;
  json?: unknown;
  /** A raw request body, such as a `File`, sent as is. */
  body?: BodyInit;
  signal?: AbortSignal;
}

type Method = "$get" | "$post" | "$put" | "$patch" | "$delete";
type Call = (opts?: CallOptions) => Promise<Response>;
export type ApiNode = { [segment: string]: ApiNode } & Record<Method, Call>;

const VERBS: Record<Method, string> = { $get: "GET", $post: "POST", $put: "PUT", $patch: "PATCH", $delete: "DELETE" };

/** Builds `/api/<path>` from the property chain: `api.sessions[":id"].stop.$post({ param: { id } })`. */
export function buildUrl(segments: string[], opts: CallOptions = {}): string {
  const path = segments.map((s) => (s.startsWith(":") ? encodeURIComponent(opts.param?.[s.slice(1)] ?? "") : s)).join("/");
  const query = Object.entries(opts.query ?? {})
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  return `${API_URL}/api/${path}${query ? `?${query}` : ""}`;
}

function node(segments: string[]): ApiNode {
  return new Proxy(() => {}, {
    get(_t, prop: string) {
      if (prop in VERBS) {
        return (opts: CallOptions = {}) =>
          fetch(buildUrl(segments, opts), {
            method: VERBS[prop as Method],
            credentials: "include",
            signal: opts.signal,
            ...(opts.body !== undefined
              ? { body: opts.body }
              : opts.json !== undefined
                ? { body: JSON.stringify(opts.json), headers: { "Content-Type": "application/json" } }
                : {}),
          });
      }
      return node([...segments, prop]);
    },
  }) as unknown as ApiNode;
}

// A small route-tree client: the routes live in the contract (claude-plans/api-contract.md), not in a shared type.
export const api: ApiNode = node([]);

/** URL of a file's bytes in a chat's scope. Each path segment is encoded, so `#` and `?` survive. */
export function fileUrl(sessionId: string, scope: FileScope, path: string, download = false): string {
  return buildUrl(["sessions", sessionId, "files", "content"], { query: { scope, path, download: download ? "1" : undefined } });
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

/** Runs a call and returns its JSON, or throws the server's `{ error }`. */
export async function getJson<T>(call: Promise<Response>, fallback = "request failed"): Promise<T> {
  const res = await call;
  if (!res.ok) throw new Error(await extractError(res, fallback));
  return (await res.json()) as T;
}
