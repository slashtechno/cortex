// The URL guard refuses Cortex's own and odd addresses, and the guarded fetch checks every redirect hop.
import { afterAll, expect, test } from "bun:test";
import { assertOpenUrl, blockedAddress, UnsafeUrl } from "../src/net/ssrf.ts";
import { guardedFetch } from "../src/net/fetch.ts";

test("loopback, link-local, metadata, reserved and disguised addresses are blocked; public and local network ones pass, but not on a network of Cortex's own", () => {
  for (const ip of [
    "127.0.0.1",
    "169.254.169.254",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:7f00:1",
    "::127.0.0.1",
    "192.0.2.1",
    "198.18.0.1",
    "240.0.0.1",
    "255.255.255.255",
    "64:ff9b::7f00:1",
    "64:ff9b:1::1",
    "2001:db8::1",
    "fec0::1",
    "ff02::1",
    "fe80::1%eth0",
    "0x7f000001",
    "2130706433",
    "127.1",
    "64:ff9b::a9fe:a9fe",
    "2002:7f00:1::",
    "not-an-ip",
    "fd00:ec2::254",
    "fd00:ec2:0:0:0:0:0:23",
    "fd20:ce::254",
    "fd00:c1::a9fe:a9fe",
    "168.63.129.16",
    "100.100.100.200",
  ])
    expect([ip, blockedAddress(ip)]).toEqual([ip, true]);
  for (const ip of [
    "192.168.1.1",
    "10.1.2.3",
    "100.64.0.1",
    "fd00::1",
    "::ffff:10.0.0.1",
    "1.1.1.1",
    "93.184.216.34",
    "100.63.255.255",
    "100.128.0.1",
    "2606:4700:4700::1111",
    "::ffff:8.8.8.8",
    "64:ff9b::808:808",
    "2002:808:808::1",
  ])
    expect([ip, blockedAddress(ip)]).toEqual([ip, false]);
  for (const ip of ["172.18.0.3", "::ffff:172.18.0.3"]) expect([ip, blockedAddress(ip, ["172.18.0.2/16", "fd12::2/64"])]).toEqual([ip, true]);
  expect(blockedAddress("192.168.1.1", ["172.18.0.2/16"])).toBe(false);
});

test("a URL must be http(s), carry no user name, and resolve only to addresses core may open", async () => {
  const dns = (map: Record<string, string[]>) => async (h: string) => map[h] ?? [];
  const resolve = dns({
    "good.example": ["93.184.216.34"],
    "mixed.example": ["93.184.216.34", "127.0.0.1"],
    "meta.example": ["169.254.169.254"],
    "nas.example": ["192.168.1.5"],
    "host.docker.internal": ["0.250.250.254"],
  });
  expect((await assertOpenUrl("https://good.example/x", resolve)).hostname).toBe("good.example");
  for (const host of ["nas.example", "host.docker.internal"]) expect((await assertOpenUrl(`http://${host}:8123/`, resolve)).hostname).toBe(host);
  for (const bad of [
    "file:///etc/passwd",
    "gopher://good.example",
    "https://user:pw@good.example",
    "https://mixed.example",
    "https://meta.example",
    "https://nowhere.example",
    "http://127.0.0.1:8792/api",
    "http://[::1]/",
    "http://0x7f000001/",
    "http://2130706433/",
    "not a url",
  ])
    await expect(assertOpenUrl(bad, resolve)).rejects.toBeInstanceOf(UnsafeUrl);
});

const servers: ReturnType<typeof Bun.serve>[] = [];
afterAll(() => servers.forEach((s) => void s.stop(true)));

test("every redirect hop is checked, a POST becomes a GET on 303, and credentials stop at another origin", async () => {
  const seen: { path: string; method: string; auth: string | null }[] = [];
  const other = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req) => (seen.push({ path: `other${new URL(req.url).pathname}`, method: req.method, auth: req.headers.get("authorization") }), new Response("other")),
  });
  const main: ReturnType<typeof Bun.serve> = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req): Response {
      const path = new URL(req.url).pathname;
      seen.push({ path, method: req.method, auth: req.headers.get("authorization") });
      if (path === "/hop") return Response.redirect(`http://127.0.0.1:${main.port}/end`, 303);
      if (path === "/away") return Response.redirect(`http://localhost:${other.port}/x`, 302);
      if (path === "/internal") return Response.redirect("http://169.254.169.254/latest/meta-data", 302);
      if (path === "/loop") return Response.redirect(`http://127.0.0.1:${main.port}/loop`, 302);
      return new Response("end");
    },
  });
  servers.push(main, other);
  // Loopback stands in for public here; the metadata address stays blocked.
  const f = guardedFetch({
    pick: async (host) => {
      if (host === "169.254.169.254") throw new UnsafeUrl("blocked");
      return ["127.0.0.1"];
    },
  });
  const r = await f(`http://127.0.0.1:${main.port}/hop`, { method: "POST", body: "x", headers: { authorization: "Bearer t" } });
  expect(await r.text()).toBe("end");
  expect(seen.slice(-2)).toEqual([
    { path: "/hop", method: "POST", auth: "Bearer t" },
    { path: "/end", method: "GET", auth: "Bearer t" },
  ]);

  await f(`http://127.0.0.1:${main.port}/away`, { headers: { authorization: "Bearer t", "x-api-key": "k" } });
  expect(seen.at(-1)).toEqual({ path: "other/x", method: "GET", auth: null });

  await expect(f(`http://127.0.0.1:${main.port}/internal`)).rejects.toBeInstanceOf(UnsafeUrl);
  await expect(f(`http://127.0.0.1:${main.port}/loop`)).rejects.toThrow("redirects");
});

test("a guarded fetch connects to the address that was checked, with no second lookup, also when ALL_PROXY names a SOCKS proxy, which Bun ignores", async () => {
  const site = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (req) => new Response(req.headers.get("host")) });
  servers.push(site);
  // Only `pick` knows this name, so a lookup by anything else fails.
  const f = guardedFetch({ pick: async () => ["127.0.0.1"] });
  expect(await (await f(`http://rebind.test:${site.port}/`)).text()).toBe(`rebind.test:${site.port}`);
  process.env.ALL_PROXY = "socks5://127.0.0.1:1";
  try {
    expect(await (await f(`http://rebind.test:${site.port}/`)).text()).toBe(`rebind.test:${site.port}`);
  } finally {
    delete process.env.ALL_PROXY;
  }
});
