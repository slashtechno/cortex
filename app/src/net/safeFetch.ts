// Shared by ics_calendar's feed fetch and tools/httpRequest.ts's http_request tool — both take a
// model/caller-supplied URL and need the same protections: the initial hostname AND every redirect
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
  // Called before every hop AFTER the first (i.e. once per redirect actually followed, never for
  // the starting URL) — lets a caller apply its own per-hop policy on top of the unconditional
  // SSRF check below. http_request uses this to re-run the tier-3 content classifier on any
  // redirect that crosses to a different host: checkPermission only ever reviews the ORIGINAL url
  // argument before execute() runs, so without this, a call approved for one destination could
  // silently end up actually talking to a completely different one via a redirect chain the
  // approval never covered — a security review flagged exactly this gap. ics_calendar doesn't pass
  // this (it's trust: "sandboxed", so there's no content gate to keep in sync with in the first
  // place — only the SSRF check applies there, and that already runs on every hop unconditionally).
  onRedirectHop?: (url: URL, method: string, body: string | undefined) => Promise<{ allowed: boolean; reason?: string }>;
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
// 1MB — bounds memory and the durable event, not what the model sees: run/toolResultLimit.ts
// caps the result itself, and http_request converts HTML to text before that. Big enough that a
// script-heavy page's actual content (often past the 256KB mark) still arrives.
const DEFAULT_MAX_BODY_BYTES = 1_048_576;

// Headers that must never survive a redirect to a DIFFERENT host — Authorization/Cookie are
// credentials scoped to the host the caller intended them for; forwarding them unconditionally to
// wherever a 3xx Location header points would leak them to any host that can get itself
// redirected to, including one under an attacker's control. Same behavior browsers already apply
// to cross-origin redirects. Case-insensitive since HTTP header names are.
const CREDENTIAL_HEADERS = new Set(["authorization", "cookie", "proxy-authorization"]);

function stripCredentialHeaders(headers: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!headers) return headers;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!CREDENTIAL_HEADERS.has(k.toLowerCase())) out[k] = v;
  }
  return out;
}

// Streams the response body up to maxBodyBytes instead of buffering the whole thing first and
// truncating after — res.arrayBuffer() would read an arbitrarily large response fully into memory
// before any cap ever applied, making the cap decorative against a malicious/misbehaving server
// that just sends a huge body. reader.cancel() on hitting the cap actually stops the underlying
// connection from continuing to download bytes we're going to discard anyway, rather than letting
// it keep reading to completion in the background.
async function readBodyCapped(res: Response, maxBodyBytes: number): Promise<{ text: string; truncated: boolean }> {
  if (!res.body) return { text: "", truncated: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBodyBytes) {
        const keep = value.byteLength - (total - maxBodyBytes);
        if (keep > 0) chunks.push(value.subarray(0, keep));
        truncated = true;
        await reader.cancel();
        break;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.byteLength;
  }
  return { text: new TextDecoder().decode(combined), truncated };
}

export async function safeFetch(startUrl: string, opts: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = opts.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const maxBodyBytes = opts.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  let currentUrl = startUrl;
  let method = opts.method ?? "GET";
  let body = opts.body;
  let headers = opts.headers;
  let previousHost: string | null = null;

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
    // Only for an actual redirect hop (hop > 0), never the original URL — that one was already
    // reviewed by checkPermission (for an "egress" caller like http_request) before this function
    // was ever called; re-running it here too would just be a duplicate classify() call.
    if (hop > 0 && opts.onRedirectHop) {
      const decision = await opts.onRedirectHop(parsed, method, body);
      if (!decision.allowed) {
        return { ok: false, error: decision.reason ?? "This redirect was not allowed." };
      }
    }
    if (previousHost !== null && parsed.hostname !== previousHost) {
      headers = stripCredentialHeaders(headers);
    }
    previousHost = parsed.hostname;

    let res: Response;
    try {
      res = await fetch(currentUrl, {
        method,
        headers,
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

    const { text, truncated } = await readBodyCapped(res, maxBodyBytes);
    const responseHeaders: Record<string, string> = {};
    res.headers.forEach((v, k) => (responseHeaders[k] = v));
    return { ok: true, status: res.status, headers: responseHeaders, body: text, truncated };
  }
  return { ok: false, error: "Too many redirects." };
}
