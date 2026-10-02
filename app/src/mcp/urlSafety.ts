import { resolvesToBlockedAddress } from "../net/ssrfGuard.ts";

export class UnsafeMcpUrlError extends Error {}

// Checked at connect time (mcp/registry.ts) and by the test endpoint (routes/mcp.ts).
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
  if (await resolvesToBlockedAddress(url.hostname)) {
    throw new UnsafeMcpUrlError(`"${url.hostname}" is private, loopback, or does not resolve — refusing to connect`);
  }
}
