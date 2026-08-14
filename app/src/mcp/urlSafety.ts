// SSRF guard for MCP server URLs — a user-configured URL is naturally
// server-side-fetched (that's what an MCP server connection is), which
// makes it a classic SSRF vector: pointing it at 127.0.0.1, a Docker-
// internal service, or a cloud metadata endpoint instead of a real MCP
// server. Checked at both connect time (mcp/registry.ts) and the test
// endpoint (routes/mcp.ts) — not just the one a human is more likely to
// notice a bad response from.
import { lookup } from "node:dns/promises";
import { isIPv4, isIPv6 } from "node:net";

export class UnsafeMcpUrlError extends Error {}

function isPrivateIPv4(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 127 || // loopback
    a === 10 || // RFC1918
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) || // link-local
    a === 0
  );
}

function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  return (
    normalized === "::1" || // loopback
    normalized.startsWith("fe80:") || // link-local
    normalized.startsWith("fc") || // unique local (fc00::/7)
    normalized.startsWith("fd")
  );
}

export async function assertSafeMcpUrl(rawUrl: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new UnsafeMcpUrlError("not a valid URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new UnsafeMcpUrlError(`unsupported scheme "${url.protocol}" — only http(s) MCP servers are supported`);
  }

  // url.hostname keeps IPv6 literals bracket-wrapped ("[::1]"), which
  // node:net's isIPv6/isIP don't recognize — strip them before checking.
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (isIPv4(hostname) && isPrivateIPv4(hostname)) {
    throw new UnsafeMcpUrlError(`"${hostname}" is a private/loopback address — refusing to connect`);
  }
  if (isIPv6(hostname) && isPrivateIPv6(hostname)) {
    throw new UnsafeMcpUrlError(`"${hostname}" is a private/loopback address — refusing to connect`);
  }
  if (!isIPv4(hostname) && !isIPv6(hostname)) {
    // Resolve the hostname so "notarealhost.attacker.com" that DNS-rebinds
    // to 127.0.0.1 is caught too, not just literal IPs typed into the URL.
    const records = await lookup(hostname, { all: true }).catch(() => []);
    for (const { address, family } of records) {
      if ((family === 4 && isPrivateIPv4(address)) || (family === 6 && isPrivateIPv6(address))) {
        throw new UnsafeMcpUrlError(`"${hostname}" resolves to a private/loopback address — refusing to connect`);
      }
    }
  }
}
