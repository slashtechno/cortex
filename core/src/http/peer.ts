// The socket peer of a request, the protocol the browser used, and the box's addresses, which core refuses.
import type { Context } from "hono";
import { lookup } from "node:dns/promises";

/** What a listener passes as the request's env: the peer lookup, and the protocol when the listener sits behind an HTTPS front of its own. */
export type ServerEnv = { requestIP?: (r: Request) => { address: string } | null; proto?: "https" };

export const normalize = (ip: string) => ip.replace(/^::ffff:/, "");

export function peerAddress(c: Context): string | null {
  const ip = (c.env as ServerEnv | undefined)?.requestIP?.(c.req.raw)?.address;
  return ip ? normalize(ip) : null;
}

export type ProxyCheck = { isProxy(ip: string): Promise<boolean> };

const REFRESH_MS = 5000;

/** Resolves names or addresses (space- or comma-separated) to addresses, again on a miss (a restarted container gets a new one), at most every 5 s. */
export function proxyCheck(names: string, resolve = async (n: string) => (await lookup(n, { all: true })).map((a) => normalize(a.address))): ProxyCheck {
  const list = names.split(/[\s,]+/).filter(Boolean);
  let known = new Set<string>();
  let at = 0;
  // Requests that miss while a lookup is in flight wait for it instead of seeing the old set.
  let pending: Promise<void> | null = null;
  const refresh = () =>
    (pending ??= (async () => {
      at = Date.now();
      const found = await Promise.all(list.map((n) => resolve(n).catch(() => [...known])));
      known = new Set(found.flat());
    })().finally(() => (pending = null)));
  return {
    async isProxy(ip) {
      if (!known.has(ip) && (pending || Date.now() - at > REFRESH_MS)) await refresh();
      return known.has(ip);
    },
  };
}

/** The address to rate-limit: the socket peer. */
export const clientIp = (c: Context): string => peerAddress(c) ?? "unknown";

/** The protocol the browser used: https on the Tailscale listener, CORTEX_URL's under its name, else the request's. */
export function requestProto(c: Context, site?: URL | null): "http" | "https" {
  const forced = (c.env as ServerEnv | undefined)?.proto;
  if (forced) return forced;
  const host = c.req.header("host");
  if (site && host && URL.canParse(`http://${host}`) && new URL(`http://${host}`).hostname.toLowerCase() === site.hostname) return site.protocol === "https:" ? "https" : "http";
  return new URL(c.req.url).protocol === "https:" ? "https" : "http";
}
