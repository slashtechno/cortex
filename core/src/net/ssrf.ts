// One blocklist for addresses core must not reach for a user or a model: private, loopback, link-local, CGNAT and reserved ranges.
// The check resolves the name once and the connection resolves it again, so a name that changes its answer in between is not caught.
import { BlockList, isIP } from "node:net";
import { lookup } from "node:dns/promises";

const V4 = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/4",
  "240.0.0.0/4",
];
const V6 = ["::/128", "::1/128", "100::/64", "2001::/32", "2001:db8::/32", "fc00::/7", "fe80::/10", "fec0::/10", "ff00::/8"];

const BLOCKED = new BlockList();
for (const cidr of V6) {
  const [addr, bits] = cidr.split("/") as [string, string];
  BLOCKED.addSubnet(addr, Number(bits), "ipv6");
}
for (const cidr of V4) {
  const [addr, bits] = cidr.split("/") as [string, string];
  const n = Number(bits);
  // BlockList also matches IPv4-mapped IPv6 (::ffff:a.b.c.d) against these.
  BLOCKED.addSubnet(addr, n, "ipv4");
  // IPv6 forms that embed an IPv4 address reach the same hosts: NAT64, IPv4-compatible and 6to4.
  const [a, b, c, d] = addr.split(".").map(Number) as [number, number, number, number];
  const hi = ((a << 8) | b).toString(16);
  const lo = ((c << 8) | d).toString(16);
  BLOCKED.addSubnet(`64:ff9b::${hi}:${lo}`, 96 + n, "ipv6");
  BLOCKED.addSubnet(`::${hi}:${lo}`, 96 + n, "ipv6");
  BLOCKED.addSubnet(`2002:${hi}:${lo}::`, 16 + n, "ipv6");
}

/** Anything that is not an IP address counts as blocked. */
export function blockedAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 0) return true;
  return BLOCKED.check(v === 6 ? ip.split("%")[0]! : ip, v === 6 ? "ipv6" : "ipv4");
}

export type Resolve = (host: string) => Promise<string[]>;
const resolveAll: Resolve = async (host) => (await lookup(host, { all: true })).map((r) => r.address);

// Every answer must be public: DNS could return a public address first and an internal one second.
export async function blockedHost(host: string, resolve: Resolve = resolveAll): Promise<boolean> {
  const bare = host.replace(/^\[|\]$/g, "");
  if (isIP(bare)) return blockedAddress(bare);
  try {
    const all = await resolve(bare);
    return all.length === 0 || all.some(blockedAddress);
  } catch {
    return true;
  }
}

export class UnsafeUrl extends Error {}

/** The address to connect to for a host, when every address it resolves to is public; connecting to exactly this one leaves no second lookup to rebind. */
export async function publicAddress(host: string, resolve: Resolve = resolveAll): Promise<string> {
  const bare = host.replace(/^\[|\]$/g, "");
  let all: string[];
  try {
    all = isIP(bare) ? [bare] : await resolve(bare);
  } catch {
    all = [];
  }
  if (!all.length || all.some(blockedAddress)) throw new UnsafeUrl(`${bare} is a private, local or unresolvable address.`);
  return all[0]!;
}

/** Throws unless the URL is http(s) and its host resolves only to public addresses. */
export async function assertPublicUrl(raw: string, resolve?: Resolve): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrl(`${raw} is not a valid URL.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new UnsafeUrl(`Only http and https addresses are allowed, not ${url.protocol}`);
  if (url.username || url.password) throw new UnsafeUrl("Addresses with a user name or password are not allowed.");
  if (await blockedHost(url.hostname, resolve)) throw new UnsafeUrl(`${url.hostname} is a private, local or unresolvable address.`);
  return url;
}

/** A URL check for adapters; tests swap in one that allows the loopback servers they start. */
export type UrlGuard = (raw: string) => Promise<URL>;
export const publicOnly: UrlGuard = (raw) => assertPublicUrl(raw);

/** Lets exactly one host and port through, as the URL names them; every other address, including redirects elsewhere, still goes through `guard`. */
export function allowingHost(host: string, guard: UrlGuard): UrlGuard {
  const allowed = host.toLowerCase();
  return async (raw) => {
    const url = URL.canParse(raw) ? new URL(raw) : null;
    if (url && /^https?:$/.test(url.protocol) && !url.username && !url.password && url.host.toLowerCase() === allowed) return url;
    return guard(raw);
  };
}
