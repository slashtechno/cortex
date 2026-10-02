import { expect, test } from "bun:test";
import { assertSafeMcpUrl, UnsafeMcpUrlError } from "../../src/mcp/urlSafety.ts";

test("rejects ranges the old private-IP list missed", async () => {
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
