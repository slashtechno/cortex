// The socket peer of a request, and the one proxy (the gateway) whose X-Forwarded-For is believed.
import type { Context } from "hono";
import { lookup } from "node:dns/promises";

type ServerEnv = { requestIP?: (r: Request) => { address: string } | null };

const normalize = (ip: string) => ip.replace(/^::ffff:/, "");
export const isLoopback = (ip: string) => ip === "::1" || ip.startsWith("127.");

export function peerAddress(c: Context): string | null {
  const ip = (c.env as ServerEnv | undefined)?.requestIP?.(c.req.raw)?.address;
  return ip ? normalize(ip) : null;
}

export type ProxyCheck = { isProxy(ip: string): Promise<boolean> };

const REFRESH_MS = 5000;

/** Resolves the proxy's name to its addresses, again on a miss (a restarted container gets a new one), at most every 5 s. */
export function proxyCheck(name: string, resolve = async (n: string) => (await lookup(n, { all: true })).map((a) => normalize(a.address))): ProxyCheck {
  let known = new Set<string>();
  let at = 0;
  // Requests that miss while a lookup is in flight wait for it instead of seeing the old set.
  let pending: Promise<void> | null = null;
  const refresh = () =>
    (pending ??= (async () => {
      at = Date.now();
      known = new Set(await resolve(name).catch(() => [...known]));
    })().finally(() => (pending = null)));
  return {
    async isProxy(ip) {
      if (!known.has(ip) && (pending || Date.now() - at > REFRESH_MS)) await refresh();
      return known.has(ip);
    },
  };
}

/** The address to rate-limit: X-Forwarded-For only when the socket peer is the trusted proxy. */
export async function clientIp(c: Context, proxy?: ProxyCheck): Promise<string> {
  const peer = peerAddress(c);
  if (peer && proxy && (await proxy.isProxy(peer))) {
    const forwarded = c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim();
    if (forwarded) return normalize(forwarded);
  }
  return peer ?? "unknown";
}

/** The protocol the browser used: X-Forwarded-Proto only when the socket peer is the trusted proxy, else the request's own. */
export async function requestProto(c: Context, proxy?: ProxyCheck): Promise<"http" | "https"> {
  const peer = peerAddress(c);
  if (peer && proxy && (await proxy.isProxy(peer))) {
    const p = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
    if (p === "http" || p === "https") return p;
  }
  return new URL(c.req.url).protocol === "https:" ? "https" : "http";
}
