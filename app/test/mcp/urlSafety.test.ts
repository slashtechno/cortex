// SSRF guard for MCP server URLs: blocked ranges, schemes and unresolvable hosts.
import { expect, test } from "bun:test";
import { assertSafeMcpUrl, UnsafeMcpUrlError } from "../../src/mcp/urlSafety.ts";

test("rejects carrier-grade NAT, benchmark, multicast and IPv6 forms of internal addresses", async () => {
  for (const url of [
    "http://100.64.0.1/mcp",
    "http://198.18.0.1/mcp",
    "http://224.0.0.1/mcp",
    "http://[::ffff:7f00:1]/mcp",
    "http://[::ffff:127.0.0.1]/mcp",
    "http://[0:0:0:0:0:0:0:1]/mcp",
    "http://[fe90::1]/mcp",
  ]) {
    await expect(assertSafeMcpUrl(url)).rejects.toBeInstanceOf(UnsafeMcpUrlError);
  }
});

test("fails closed when the hostname does not resolve", async () => {
  await expect(assertSafeMcpUrl("https://does-not-exist.invalid/mcp")).rejects.toBeInstanceOf(UnsafeMcpUrlError);
});

test("rejects a hostname that resolves to loopback", async () => {
  await expect(assertSafeMcpUrl("http://localhost:3000/mcp")).rejects.toBeInstanceOf(UnsafeMcpUrlError);
});

test("allows a public literal IP", async () => {
  await expect(assertSafeMcpUrl("https://8.8.8.8/mcp")).resolves.toBeUndefined();
});

test("rejects loopback and private-range literal IPs", async () => {
  for (const url of [
    "http://127.0.0.1:8080/mcp",
    "http://10.0.0.5/mcp",
    "http://192.168.1.1/mcp",
    "http://172.16.0.1/mcp",
    "http://169.254.169.254/latest/meta-data",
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
