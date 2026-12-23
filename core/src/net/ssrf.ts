// Which addresses core may open for a user or a model. The local network is open, since any command reaches it too;
// closed are core's own loopback and container network, where the box daemon and the browsers' controls listen, and cloud metadata.
import { existsSync } from "node:fs";
import { isIP } from "node:net";
import { lookup } from "node:dns/promises";
import { networkInterfaces } from "node:os";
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

const LOCAL = new Set(["private", "uniqueLocal", "carrierGradeNat"]);
// Metadata and credential services outside the link-local range, as each cloud documents them.
const METADATA = new Set([
  "fd00:ec2::254", // AWS
  "fd00:ec2::23", // AWS EKS Pod Identity
  "fd20:ce::254", // Google Cloud
  "fd00:c1::a9fe:a9fe", // Oracle Cloud
  "100.100.100.200", // Alibaba Cloud
  "168.63.129.16", // Azure's host agent
]);
/** The host's name in a container; some Docker programs give it an address from a reserved range. */
const DOCKER_HOST = "host.docker.internal";

type Address = ReturnType<typeof ipaddr.parse>;

/** The address reached, or null for text that is not one: node's strict reading first, since ipaddr.js also accepts hex, octal and single-number IPv4. */
function parsed(ip: string): Address | null {
  const bare = ip.split("%")[0]!;
  if (isIP(bare) === 0) return null;
  const a = ipaddr.parse(bare);
  return a.kind() === "ipv6" ? (embedded(a as V6) ?? a) : a;
}

/** An address on the local network, a VPN's included. */
export const localAddress = (ip: string): boolean => LOCAL.has(parsed(ip)?.range() ?? "");

/** The networks core's container is on. Outside a container core shares the user's own network, so there are none. */
const ownNetworks = () =>
  ["/.dockerenv", "/run/.containerenv"].some((f) => existsSync(f))
    ? Object.values(networkInterfaces())
        .flat()
        .flatMap((i) => i?.cidr ?? [])
    : [];

/** Only public and local network addresses pass. `own`: networks that are Cortex's. */
export function blockedAddress(ip: string, own: string[] = ownNetworks()): boolean {
  const a = parsed(ip);
  if (!a || METADATA.has(a.toString())) return true;
  if (a.range() !== "unicast" && !LOCAL.has(a.range())) return true;
  return own.some((cidr) => {
    const [net, bits] = ipaddr.parseCIDR(cidr);
    return net.kind() === a.kind() && a.match(net, bits);
  });
}

export type Resolve = (host: string) => Promise<string[]>;
const resolveAll: Resolve = async (host) => (await lookup(host, { all: true })).map((r) => r.address);

export class UnsafeUrl extends Error {}

/**
 * The addresses to connect to for a host, IPv4 first, when every one it resolves to is allowed (DNS could answer an allowed
 * address first and an internal one second); connecting to exactly these leaves no second lookup to rebind.
 */
export async function openAddresses(host: string, resolve: Resolve = resolveAll): Promise<string[]> {
  const bare = host.replace(/^\[|\]$/g, "");
  const all = isIP(bare) ? [bare] : await resolve(bare).catch(() => []);
  if (!all.length) throw new UnsafeUrl(`Can't find ${bare}. Check the address.`);
  if (bare !== DOCKER_HOST && all.some((ip) => blockedAddress(ip)))
    throw new UnsafeUrl(`Cortex does not open ${bare}: it is an internal address of its own or of a cloud provider. The computer Cortex runs on is ${DOCKER_HOST}.`);
  // Many homes and VPSes have no IPv6 route, so an IPv4 answer goes first.
  return [...all.filter((a) => isIP(a) === 4), ...all.filter((a) => isIP(a) !== 4)];
}

/** An http(s) URL without credentials in it; throws for anything else. */
export function webUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrl(`${raw} is not a valid URL.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new UnsafeUrl(`Only http and https addresses are allowed, not ${url.protocol}`);
  if (url.username || url.password) throw new UnsafeUrl("Addresses with a user name or password are not allowed.");
  return url;
}

/** Throws unless the URL is http(s) and core may open its host. */
export async function assertOpenUrl(raw: string, resolve?: Resolve): Promise<URL> {
  const url = webUrl(raw);
  await openAddresses(url.hostname, resolve);
  return url;
}

/** A URL check for adapters; tests swap in one that allows the loopback servers they start. */
export type UrlGuard = (raw: string) => Promise<URL>;
