// One blocklist for every URL that comes from an untrusted source: the sandbox egress proxy,
// safeFetch, and MCP server URLs. Callers connect to the address resolvePublicAddress returns,
// so DNS cannot answer differently between the check and the connection.
import { isIP } from "node:net";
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

// Ranges that embed an IPv4 address (mapped, NAT64, 6to4) are handled separately below.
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

type Cidr = { bytes: number[]; bits: number };

function parseIPv4(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const bytes = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return bytes.every((b) => b >= 0 && b <= 255) ? bytes : null;
}

function parseIPv6(ip: string): number[] | null {
  let s = ip.split("%")[0].toLowerCase();
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    const v4 = parseIPv4(dotted[1]);
    if (!v4) return null;
    s = `${s.slice(0, -dotted[1].length)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const groups = (h: string) => (h === "" ? [] : h.split(":"));
  const head = groups(halves[0]);
  const tail = halves.length === 2 ? groups(halves[1]) : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  const bytes: number[] = [];
  for (const g of all) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    const n = parseInt(g, 16);
    bytes.push(n >> 8, n & 0xff);
  }
  return bytes;
}

function parseCidr(cidr: string): Cidr {
  const [addr, bits] = cidr.split("/");
  const bytes = addr.includes(":") ? parseIPv6(addr) : parseIPv4(addr);
  if (!bytes) throw new Error(`bad CIDR ${cidr}`);
  return { bytes, bits: Number(bits) };
}

const V4_TABLE = V4_BLOCKED.map(parseCidr);
const V6_TABLE = V6_BLOCKED.map(parseCidr);

function inCidr(bytes: number[], { bytes: net, bits }: Cidr): boolean {
  for (let i = 0; i < bits; i += 8) {
    const mask = bits - i >= 8 ? 0xff : (0xff << (8 - (bits - i))) & 0xff;
    if ((bytes[i / 8] & mask) !== (net[i / 8] & mask)) return false;
  }
  return true;
}

function v4Blocked(bytes: number[]): boolean {
  return V4_TABLE.some((c) => inCidr(bytes, c));
}

function v6Blocked(b: number[]): boolean {
  const zeros = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  // ::ffff:a.b.c.d (mapped) and ::a.b.c.d (compatible)
  if (zeros(0, 10) && ((b[10] === 0xff && b[11] === 0xff) || zeros(10, 12))) return v4Blocked(b.slice(12));
  // 64:ff9b::/96 (NAT64)
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zeros(4, 12)) return v4Blocked(b.slice(12));
  // 2002::/16 (6to4) embeds the v4 address in bytes 2-5
  if (b[0] === 0x20 && b[1] === 0x02) return v4Blocked(b.slice(2, 6));
  return V6_TABLE.some((c) => inCidr(b, c));
}

export function ipInBlockedRange(ip: string): boolean {
  const version = isIP(ip);
  const bytes = version === 4 ? parseIPv4(ip) : version === 6 ? parseIPv6(ip) : null;
  if (!bytes) return true; // unparseable: fail closed
  return version === 4 ? v4Blocked(bytes) : v6Blocked(bytes);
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
