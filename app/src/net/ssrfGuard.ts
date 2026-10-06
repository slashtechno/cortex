// One blocklist for every URL that comes from an untrusted source: the sandbox egress proxy,
// safeFetch, and MCP server URLs. Callers connect to the address resolvePublicAddress returns,
// so DNS cannot answer differently between the check and the connection.
import { BlockList, isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";

const V4_BLOCKED = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10", // CGNAT, Tailscale
  "127.0.0.0/8",
  "169.254.0.0/16", // link-local, cloud metadata
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/4", // multicast
  "240.0.0.0/4", // reserved, broadcast
];

const V6_BLOCKED = [
  "::/128",
  "::1/128",
  "100::/64",
  "2001::/32", // Teredo
  "2001:db8::/32",
  "fc00::/7",
  "fe80::/10",
  "fec0::/10",
  "ff00::/8",
];

const BLOCKED = new BlockList();
for (const cidr of V6_BLOCKED) {
  const [addr, bits] = cidr.split("/");
  BLOCKED.addSubnet(addr, Number(bits), "ipv6");
}
for (const cidr of V4_BLOCKED) {
  const [addr, bits] = cidr.split("/");
  const n = Number(bits);
  BLOCKED.addSubnet(addr, n, "ipv4"); // BlockList also matches ::ffff:a.b.c.d (mapped) against these
  // IPv6 ranges that embed an IPv4 address block the same addresses: NAT64, IPv4-compatible and 6to4.
  const [a, b, c, d] = addr.split(".").map(Number);
  const hi = ((a << 8) | b).toString(16);
  const lo = ((c << 8) | d).toString(16);
  BLOCKED.addSubnet(`64:ff9b::${hi}:${lo}`, 96 + n, "ipv6");
  BLOCKED.addSubnet(`::${hi}:${lo}`, 96 + n, "ipv6");
  BLOCKED.addSubnet(`2002:${hi}:${lo}::`, 16 + n, "ipv6");
}

export function ipInBlockedRange(ip: string): boolean {
  const version = isIP(ip);
  if (version === 0) return true; // not an IP: fail closed
  return BLOCKED.check(version === 6 ? ip.split("%")[0] : ip, version === 6 ? "ipv6" : "ipv4");
}

export interface PublicAddress {
  address: string;
  family: 4 | 6;
}

// Every record must be public, or none is used: DNS could return a benign address first and an
// internal one second. Resolution failure returns null.
export async function resolvePublicAddress(host: string): Promise<PublicAddress | null> {
  const bare = host.replace(/^\[|\]$/g, "");
  const literal = isIP(bare);
  if (literal) return ipInBlockedRange(bare) ? null : { address: bare, family: literal as 4 | 6 };
  try {
    const records = await dnsLookup(bare, { all: true });
    if (records.length === 0 || records.some((r) => ipInBlockedRange(r.address))) return null;
    return { address: records[0].address, family: records[0].family as 4 | 6 };
  } catch {
    return null;
  }
}

export async function resolvesToBlockedAddress(host: string): Promise<boolean> {
  return (await resolvePublicAddress(host)) === null;
}
