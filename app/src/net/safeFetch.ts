// Fetch for model- or caller-supplied URLs (http_request, ics_calendar). Every hop, including each
// redirect, is checked against the SSRF blocklist and connected to the vetted IP, so DNS cannot
// answer differently between the check and the connection.
import { isIP } from "node:net";
import { resolvePublicAddress } from "./ssrfGuard.ts";

export interface SafeFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxRedirects?: number;
  maxBodyBytes?: number;
  // Runs before each redirect hop (never the starting URL). http_request re-classifies redirects
  // here because checkPermission only reviews the original url argument.
  onRedirectHop?: (url: URL, method: string, body: string | undefined) => Promise<{ allowed: boolean; reason?: string }>;
}

export interface SafeFetchResult {
  ok: boolean;
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  // True when the body was cut at maxBodyBytes.
  truncated?: boolean;
  error?: string;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_REDIRECTS = 5;
// Bounds memory and the durable event; run/toolResultLimit.ts caps what the model sees.
const DEFAULT_MAX_BODY_BYTES = 1_048_576;

// Credentials are scoped to the host the caller meant; dropped on a cross-host redirect like browsers do.
const CREDENTIAL_HEADERS = new Set(["authorization", "cookie", "proxy-authorization"]);

function stripCredentialHeaders(headers: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!headers) return headers;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!CREDENTIAL_HEADERS.has(k.toLowerCase())) out[k] = v;
  }
  return out;
}

function withoutHostHeader(headers: Record<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(headers ?? {}).filter(([k]) => k.toLowerCase() !== "host"));
}

// Streams up to maxBodyBytes and cancels the rest, so a huge body is never fully buffered.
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
    const pinned = await resolvePublicAddress(parsed.hostname);
    if (!pinned) {
      return { ok: false, error: "This URL resolves to an internal/private address and cannot be fetched." };
    }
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

    // Connect to the vetted IP; Host and the TLS server name keep the original hostname.
    let target = currentUrl;
    let requestHeaders = headers;
    let tls: { serverName: string } | undefined;
    if (!isIP(parsed.hostname.replace(/^\[|\]$/g, ""))) {
      const ipUrl = new URL(currentUrl);
      ipUrl.hostname = pinned.family === 6 ? `[${pinned.address}]` : pinned.address;
      target = ipUrl.toString();
      requestHeaders = { ...withoutHostHeader(headers), Host: parsed.host };
      if (parsed.protocol === "https:") tls = { serverName: parsed.hostname };
    }

    let res: Response;
    try {
      res = await fetch(target, {
        method,
        headers: requestHeaders,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        ...(tls && { tls }),
      } as RequestInit);
    } catch (err) {
      return { ok: false, error: `Request failed: ${err instanceof Error ? err.message : String(err)}` };
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) return { ok: false, error: `Redirect (HTTP ${res.status}) with no Location header.` };
      currentUrl = new URL(location, currentUrl).toString();
      // Like browsers and curl -L: 303, or 301/302 on a non-GET/HEAD, becomes a bodyless GET.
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
