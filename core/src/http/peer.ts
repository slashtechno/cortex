// Who sent a request and over which protocol: the socket peer, and what a trusted proxy says in its headers.
import type { Context } from "hono";
import { lookup } from "node:dns/promises";

/** What a trusted proxy (CORTEX_PROXY or CORTEX_SIGN_IN_PROXY) says about a request: the client's address, the protocol the browser used, and, from a sign-in proxy, the user it signed in. */
export type ProxyFacts = { client: string | null; proto: "http" | "https" | null; user: string | null };

/**
 * What a listener passes as the request's env: the peer lookup, the protocol when the listener sits behind an HTTPS front of its own,
 * and the proxy's facts when the peer is the trusted proxy.
 */
export type ServerEnv = { requestIP?: (r: Request) => { address: string } | null; proto?: "https"; proxy?: ProxyFacts };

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

/**
 * Reads the headers a trusted proxy sets: the last X-Forwarded-For entry (the one it added; earlier ones are the client's own claim)
 * and X-Forwarded-Proto; and Remote-User only from a sign-in proxy, which replaces a client's own copy.
 */
export function proxyFacts(h: Headers, signIn: boolean): ProxyFacts {
  const client =
    h
      .get("x-forwarded-for")
      ?.split(",")
      .map((a) => a.trim())
      .filter(Boolean)
      .at(-1) ?? null;
  const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  return { client: client ? normalize(client) : null, proto: proto === "https" || proto === "http" ? proto : null, user: signIn ? h.get("remote-user")?.trim() || null : null };
}

const proxyOf = (c: Context) => (c.env as ServerEnv | undefined)?.proxy;

/** The address to rate-limit: the client a trusted proxy names, else the socket peer. */
export const clientIp = (c: Context): string => proxyOf(c)?.client ?? peerAddress(c) ?? "unknown";

/** The user a sign-in proxy signed in; null from any other peer. */
export const proxyUser = (c: Context): string | null => proxyOf(c)?.user ?? null;

/**
 * The protocol the browser used: a site's under its name (a chain such as a tunnel into Caddy reports the last hop's http),
 * else https on the Tailscale listener, a trusted proxy's word, else the request's.
 */
export function requestProto(c: Context, sites: URL[] = []): "http" | "https" {
  const host = c.req.header("host");
  const name = host && URL.canParse(`http://${host}`) ? new URL(`http://${host}`).hostname.toLowerCase() : null;
  const site = sites.find((s) => s.hostname === name);
  if (site) return site.protocol === "https:" ? "https" : "http";
  const forced = (c.env as ServerEnv | undefined)?.proto ?? proxyOf(c)?.proto;
  if (forced) return forced;
  return new URL(c.req.url).protocol === "https:" ? "https" : "http";
}
