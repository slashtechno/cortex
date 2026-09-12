// Shared by sandbox/egressProxy.ts (the sandbox's only route out) and any in-process code that
// fetches a URL supplied by the model — a skill's own tool args are just as attacker-influenceable
// as a sandboxed process's traffic, and a `trust: "sandboxed"` tool never gets a tier-3 classifier
// review of its destination at all (that's the whole point of "sandboxed" — see permissions/
// tiers.ts), so a skill fetching an arbitrary URL is its own SSRF surface with no other backstop.
// One blocklist, reused everywhere a URL from an untrusted source gets fetched, rather than each
// call site re-deriving (and potentially getting wrong) which address ranges are internal.
import { isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";

// The canonical SSRF target list: loopback, RFC1918 private ranges, and link-local (which includes
// 169.254.169.254, the cloud-metadata endpoint every major provider uses).
export function ipInBlockedRange(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 127) return true; // loopback
    if (a === 0) return true; // "this network"
    if (a === 10) return true; // RFC1918
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 169 && b === 254) return true; // link-local incl. cloud metadata
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::1") return true; // loopback
    if (lower.startsWith("fe80:") || lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb"))
      return true; // link-local fe80::/10
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // unique-local fc00::/7
    // ::ffff:a.b.c.d IPv4-mapped — check the embedded IPv4 too.
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return ipInBlockedRange(mapped[1]);
    return false;
  }
  return true; // not a parseable IP at all — fail closed rather than let something unrecognized through
}

// Resolves `host` (a hostname or a literal IP) and checks every resulting address — a hostname
// that resolves to more than one A/AAAA record must have ALL of them checked, not just the first,
// or DNS could hand back a benign address first and an internal one second.
export async function resolvesToBlockedAddress(host: string): Promise<boolean> {
  if (isIP(host)) return ipInBlockedRange(host);
  try {
    const records = await dnsLookup(host, { all: true });
    return records.some((r) => ipInBlockedRange(r.address));
  } catch {
    return true; // DNS failure — fail closed, same reasoning as classify()'s own failure mode
  }
}
