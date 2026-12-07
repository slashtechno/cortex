// The addresses core must not reach for a user or a model: private, loopback, link-local, CGNAT and reserved ranges, as ipaddr.js names them.
// The check resolves the name once and the connection resolves it again, so a name that changes its answer in between is not caught.
import { isIP } from "node:net";
import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";

type V6 = ReturnType<typeof ipaddr.IPv6.parse>;

const v4 = (hi: number, lo: number) => new ipaddr.IPv4([hi >> 8, hi & 255, lo >> 8, lo & 255]);

/** The IPv4 address an IPv6 form carries and reaches: IPv4-mapped, IPv4-compatible, NAT64 (64:ff9b::/96) and 6to4. */
function embedded(a: V6): ReturnType<typeof v4> | null {
  const p = a.parts as [number, number, number, number, number, number, number, number];
  const zero = (from: number, to: number) => p.slice(from, to).every((n) => n === 0);
  if (a.isIPv4MappedAddress()) return a.toIPv4Address();
  if (zero(0, 6)) return v4(p[6], p[7]);
  if (p[0] === 0x64 && p[1] === 0xff9b && zero(2, 6)) return v4(p[6], p[7]);
  if (p[0] === 0x2002) return v4(p[1], p[2]);
  return null;
}

/** Only global unicast addresses pass. Anything that is not an IP address counts as blocked. */
export function blockedAddress(ip: string): boolean {
  const bare = ip.split("%")[0]!;
  // node's strict reading first: ipaddr.js also accepts hex, octal and single-number IPv4.
  if (isIP(bare) === 0) return true;
  const a = ipaddr.parse(bare);
  return (a.kind() === "ipv6" ? (embedded(a as V6) ?? a) : a).range() !== "unicast";
}

export type Resolve = (host: string) => Promise<string[]>;
const resolveAll: Resolve = async (host) => (await lookup(host, { all: true })).map((r) => r.address);

// Every answer must be public: DNS could return a public address first and an internal one second.
async function blockedHost(host: string, resolve: Resolve = resolveAll): Promise<boolean> {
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

/** The addresses to connect to for a host, IPv4 first, when every address it resolves to is public; connecting to exactly these leaves no second lookup to rebind. */
export async function publicAddresses(host: string, resolve: Resolve = resolveAll): Promise<string[]> {
  const bare = host.replace(/^\[|\]$/g, "");
  let all: string[];
  try {
    all = isIP(bare) ? [bare] : await resolve(bare);
  } catch {
    all = [];
  }
  if (!all.length || all.some(blockedAddress)) throw new UnsafeUrl(`${bare} is a private, local or unresolvable address.`);
  // Many homes and VPSes have no IPv6 route, so an IPv4 answer goes first.
  return [...all.filter((a) => isIP(a) === 4), ...all.filter((a) => isIP(a) !== 4)];
}

/** The first address `publicAddresses` gives, for a client that connects once. */
export const publicAddress = async (host: string, resolve: Resolve = resolveAll): Promise<string> => (await publicAddresses(host, resolve))[0]!;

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
