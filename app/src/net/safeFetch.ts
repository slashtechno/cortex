// Shared by ics_calendar's feed fetch and tools/httpRequest.ts's http_request tool — both take a
// model/caller-supplied URL and need the same protection: the initial hostname AND every redirect
// hop checked against the internal/private-address blocklist (see ssrfGuard.ts), not just the
// first one — a plain fetch(url) auto-follows redirects, so checking only the starting URL misses
// a malicious/compromised server that 302s somewhere internal after passing that first check. This
// exact bypass was caught by a security review in ics_calendar before this file existed; extracting
// it here means http_request doesn't have to rediscover the same lesson from scratch.
import { resolvesToBlockedAddress } from "./ssrfGuard.ts";

export interface SafeFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxRedirects?: number;
  maxBodyBytes?: number;
}

export interface SafeFetchResult {
  ok: boolean;
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  // True if the real response body was longer than maxBodyBytes and got cut off — surfaced to the
  // caller rather than silently returning a partial body with no indication it's incomplete.
  truncated?: boolean;
  error?: string;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_REDIRECTS = 5;
// 256KB — generous for a real API response, bounded so one call can't dump an arbitrarily large
// document straight into the model's context.
const DEFAULT_MAX_BODY_BYTES = 262_144;

export async function safeFetch(startUrl: string, opts: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = opts.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const maxBodyBytes = opts.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  let currentUrl = startUrl;
  let method = opts.method ?? "GET";
  let body = opts.body;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      return { ok: false, error: "Invalid URL." };
    }
    if (!/^https?:$/.test(parsed.protocol)) {
      return { ok: false, error: "Only http/https URLs are supported." };
    }
    if (await resolvesToBlockedAddress(parsed.hostname)) {
      return { ok: false, error: "This URL resolves to an internal/private address and cannot be fetched." };
    }

    let res: Response;
    try {
      res = await fetch(currentUrl, {
        method,
        headers: opts.headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      return { ok: false, error: `Request failed: ${err instanceof Error ? err.message : String(err)}` };
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) return { ok: false, error: `Redirect (HTTP ${res.status}) with no Location header.` };
      currentUrl = new URL(location, currentUrl).toString();
      // Standard redirect semantics (what browsers and `curl -L` actually do): a 303, or a
      // 301/302 responding to a non-GET/HEAD request, switches the follow-up to a bodyless GET
      // rather than replaying the original method/body against a different host.
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method !== "GET" && method !== "HEAD")) {
        method = "GET";
        body = undefined;
      }
      continue;
    }

    const buf = await res.arrayBuffer();
    const truncated = buf.byteLength > maxBodyBytes;
    const text = new TextDecoder().decode(truncated ? buf.slice(0, maxBodyBytes) : buf);
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => (headers[k] = v));
    return { ok: true, status: res.status, headers, body: text, truncated };
  }
  return { ok: false, error: "Too many redirects." };
}
