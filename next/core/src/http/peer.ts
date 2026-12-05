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
  const refresh = async () => {
    at = Date.now();
    known = new Set(await resolve(name).catch(() => [...known]));
  };
  return {
    async isProxy(ip) {
      if (!known.has(ip) && Date.now() - at > REFRESH_MS) await refresh();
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
