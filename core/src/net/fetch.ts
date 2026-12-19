// fetch with the URL guard on the first address and on every redirect, since one check up front is bypassed by a redirect.

export type Guard = (url: string) => Promise<unknown>;

const MAX_REDIRECTS = 5;

// Only headers that carry no credential follow a redirect to another origin, whatever a connection names its secret.
const CROSS_ORIGIN_SAFE = new Set(["accept", "accept-language", "content-type", "user-agent", "cache-control", "pragma"]);

export function guardedFetch(guard: Guard): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    let url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let req: RequestInit = input instanceof Request ? { method: input.method, headers: input.headers, body: input.body, signal: input.signal, ...init } : { ...init };
    for (let hop = 0; ; hop++) {
      await guard(url);
      const res = await fetch(url, { ...req, redirect: "manual" });
      const location = res.headers.get("location");
      if (res.status < 300 || res.status >= 400 || !location) return res;
      if (hop >= MAX_REDIRECTS) throw new Error(`More than ${MAX_REDIRECTS} redirects from ${url}.`);
      const next = new URL(location, url);
      // Like fetch's own redirects: credentials never follow to another origin.
      if (next.origin !== new URL(url).origin && req.headers) {
        const h = new Headers(req.headers);
        for (const k of [...h.keys()]) if (!CROSS_ORIGIN_SAFE.has(k)) h.delete(k);
        req = { ...req, headers: h };
      }
      url = next.href;
      // 301, 302 and 303 turn a POST into a GET without a body; 307 and 308 repeat the request.
      if (res.status !== 307 && res.status !== 308 && req.method && req.method !== "GET" && req.method !== "HEAD") req = { ...req, method: "GET", body: undefined };
    }
  }) as typeof fetch;
}

/** A body read up to `max` bytes; past it the rest is not downloaded. */
export async function readCapped(res: Response, max: number): Promise<{ bytes: Uint8Array; cut: boolean }> {
  const reader = res.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(), cut: false };
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { bytes: Buffer.concat(parts), cut: false };
    parts.push(value);
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return { bytes: Buffer.concat(parts).subarray(0, max), cut: true };
    }
  }
}
