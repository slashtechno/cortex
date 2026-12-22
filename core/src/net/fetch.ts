// fetch that reaches public addresses only, on the first address and on every redirect.
import { proxyUrl, type PickAddress } from "./egressProxy.ts";
import { publicAddresses, webUrl } from "./ssrf.ts";

const publicOnly: PickAddress = (host) => publicAddresses(host);

const MAX_REDIRECTS = 5;

// Only headers that carry no credential follow a redirect to another origin, whatever a connection names its secret.
const CROSS_ORIGIN_SAFE = new Set(["accept", "accept-language", "content-type", "user-agent", "cache-control", "pragma"]);

/** Whether the network has its own way out for this scheme, which fetch follows by itself. A SOCKS one does not count: Bun connects directly past it. */
const networkProxy = (url: URL) =>
  [`${url.protocol.slice(0, -1)}_proxy`, "all_proxy"].some((k) => [process.env[k], process.env[k.toUpperCase()]].some((v) => v && (!v.includes("://") || /^https?:/i.test(v))));

/** `allowHost`: the one host and port, private or local, that is reached directly. `pick`: which addresses are allowed, for tests with loopback servers. */
export function guardedFetch({ allowHost, pick = publicOnly }: { allowHost?: string; pick?: PickAddress } = {}): typeof fetch {
  // The proxy connects to the address it checked, so a name cannot change its answer between the check and the connection.
  const get = async (raw: string, init: RequestInit) => {
    const url = webUrl(raw);
    if (url.host === allowHost?.toLowerCase()) return fetch(url, init);
    // Checked here too, for an error that names the address.
    await pick(url.hostname, Number(url.port || (url.protocol === "https:" ? 443 : 80)));
    return fetch(url, networkProxy(url) ? init : { ...init, proxy: await proxyUrl(pick) });
  };
  return (async (input: string | URL | Request, init?: RequestInit) => {
    let url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let req: RequestInit = input instanceof Request ? { method: input.method, headers: input.headers, body: input.body, signal: input.signal, ...init } : { ...init };
    for (let hop = 0; ; hop++) {
      const res = await get(url, { ...req, redirect: "manual" });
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
