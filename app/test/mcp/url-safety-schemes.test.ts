// SSRF guard for MCP server URLs (app/src/mcp/urlSafety.ts) — flagged by
// automated security review: a user-configured MCP URL is server-side
// fetched, so it needs the same scheme/private-range checks any SSRF-prone
// endpoint does.
import { expect, test } from "bun:test";

const { assertSafeMcpUrl, UnsafeMcpUrlError } = await import("../src/mcp/urlSafety.ts");

test("rejects loopback and private-range literal IPs", async () => {
  for (const url of [
    "http://127.0.0.1:8080/mcp",
    "http://10.0.0.5/mcp",
    "http://192.168.1.1/mcp",
    "http://172.16.0.1/mcp",
    "http://169.254.169.254/latest/meta-data", // cloud metadata endpoint
    "http://[::1]/mcp",
  ]) {
    await expect(assertSafeMcpUrl(url)).rejects.toBeInstanceOf(UnsafeMcpUrlError);
  }
});

test("rejects non-http(s) schemes", async () => {
  await expect(assertSafeMcpUrl("file:///etc/passwd")).rejects.toBeInstanceOf(UnsafeMcpUrlError);
  await expect(assertSafeMcpUrl("gopher://internal/")).rejects.toBeInstanceOf(UnsafeMcpUrlError);
});

test("rejects malformed URLs", async () => {
  await expect(assertSafeMcpUrl("not a url")).rejects.toBeInstanceOf(UnsafeMcpUrlError);
});

test("allows a normal public https URL", async () => {
  await expect(assertSafeMcpUrl("https://mcp.exa.ai/mcp?tools=web_search_exa")).resolves.toBeUndefined();
});
