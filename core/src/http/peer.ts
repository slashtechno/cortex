// The socket peer of a request, and the proxies whose X-Forwarded-For and X-Forwarded-Proto are believed.
import type { Context } from "hono";
import { lookup } from "node:dns/promises";
import { networkInterfaces } from "node:os";

/** What a listener passes as the request's env: the peer lookup, and the protocol when the listener sits behind an HTTPS front of its own. */
export type ServerEnv = { requestIP?: (r: Request) => { address: string } | null; proto?: "https" };

export const normalize = (ip: string) => ip.replace(/^::ffff:/, "");
export const isLoopback = (ip: string) => ip === "::1" || ip.startsWith("127.");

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

const interfaceAddresses = () => Object.values(networkInterfaces()).flatMap((l) => (l ?? []).map((a) => normalize(a.address.replace(/%.*$/, ""))));

/** This machine's own addresses: loopback and every interface's. A peer at one of them is a process on this host. */
export function localPeers(addresses = interfaceAddresses): ProxyCheck {
  let known = new Set<string>();
  let at = 0;
  return {
    async isProxy(ip) {
      if (isLoopback(ip)) return true;
      if (!known.has(ip) && Date.now() - at > REFRESH_MS) {
        at = Date.now();
        known = new Set(addresses());
      }
      return known.has(ip);
    },
  };
}

async function viaProxy(c: Context, proxy?: ProxyCheck): Promise<boolean> {
  const peer = peerAddress(c);
  return !!peer && !!proxy && (await proxy.isProxy(peer));
}

/** The address to rate-limit: X-Forwarded-For only when the socket peer is a trusted proxy. */
export async function clientIp(c: Context, proxy?: ProxyCheck): Promise<string> {
  if (await viaProxy(c, proxy)) {
    const forwarded = c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim();
    if (forwarded) return normalize(forwarded);
  }
  return peerAddress(c) ?? "unknown";
}

/** The protocol the browser used: the listener's own, else X-Forwarded-Proto only when the socket peer is a trusted proxy, else the request's. */
export async function requestProto(c: Context, proxy?: ProxyCheck): Promise<"http" | "https"> {
  const forced = (c.env as ServerEnv | undefined)?.proto;
  if (forced) return forced;
  if (await viaProxy(c, proxy)) {
    const p = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
    if (p === "http" || p === "https") return p;
  }
  return new URL(c.req.url).protocol === "https:" ? "https" : "http";
}
