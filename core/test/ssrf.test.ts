// The URL guard refuses private, local and odd addresses, and the guarded fetch checks every redirect hop.
import { afterAll, expect, test } from "bun:test";
import { assertPublicUrl, blockedAddress, UnsafeUrl } from "../src/net/ssrf.ts";
import { guardedFetch } from "../src/net/fetch.ts";

test("private, loopback, link-local, CGNAT, reserved and IPv4-in-IPv6 addresses are blocked; public ones pass", () => {
  for (const ip of [
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:7f00:1",
    "::ffff:10.0.0.1",
    "::ffff:100.64.0.1",
    "::127.0.0.1",
    "100.127.255.255",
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
  ])
    expect([ip, blockedAddress(ip)]).toEqual([ip, true]);
  for (const ip of ["1.1.1.1", "93.184.216.34", "100.63.255.255", "100.128.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::1"])
    expect([ip, blockedAddress(ip)]).toEqual([ip, false]);
});

test("a URL must be http(s), carry no user name, and resolve only to public addresses", async () => {
  const dns = (map: Record<string, string[]>) => async (h: string) => map[h] ?? [];
  const resolve = dns({ "good.example": ["93.184.216.34"], "mixed.example": ["93.184.216.34", "10.0.0.1"], "meta.example": ["169.254.169.254"] });
  expect((await assertPublicUrl("https://good.example/x", resolve)).hostname).toBe("good.example");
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
    await expect(assertPublicUrl(bad, resolve)).rejects.toBeInstanceOf(UnsafeUrl);
});

const servers: ReturnType<typeof Bun.serve>[] = [];
afterAll(() => servers.forEach((s) => void s.stop(true)));

test("every redirect hop is checked, a POST becomes a GET on 303, and credentials stop at another origin", async () => {
  const seen: { path: string; method: string; auth: string | null }[] = [];
  const other = Bun.serve({ port: 0, fetch: (req) => (seen.push({ path: `other${new URL(req.url).pathname}`, method: req.method, auth: req.headers.get("authorization") }), new Response("other")) });
  const main: ReturnType<typeof Bun.serve> = Bun.serve({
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

test("a connection's local network switch lets exactly its own host and port through; a redirect to any other local address is still refused", async () => {
  const other = Bun.serve({ port: 0, fetch: () => new Response("other") });
  const home: ReturnType<typeof Bun.serve> = Bun.serve({
    port: 0,
    fetch: (req) => {
      const p = new URL(req.url).pathname;
      if (p === "/same") return Response.redirect(`http://127.0.0.1:${home.port}/ok`, 302);
      if (p === "/away") return Response.redirect(`http://127.0.0.1:${other.port}/`, 302);
      if (p === "/name") return Response.redirect(`http://localhost:${home.port}/ok`, 302);
      return new Response("home");
    },
  });
  servers.push(other, home);
  const f = guardedFetch({ allowHost: `127.0.0.1:${home.port}` });
  expect(await (await f(`http://127.0.0.1:${home.port}/`)).text()).toBe("home");
  expect(await (await f(`http://127.0.0.1:${home.port}/same`)).text()).toBe("home");
  await expect(f(`http://127.0.0.1:${home.port}/away`)).rejects.toBeInstanceOf(UnsafeUrl);
  await expect(f(`http://127.0.0.1:${home.port}/name`)).rejects.toBeInstanceOf(UnsafeUrl);
  await expect(f(`http://127.0.0.1:${other.port}/`)).rejects.toBeInstanceOf(UnsafeUrl);
  await expect(f(`http://user:pw@127.0.0.1:${home.port}/`)).rejects.toBeInstanceOf(UnsafeUrl);
  // Without the switch the connection's own host is refused too.
  await expect(guardedFetch()(`http://127.0.0.1:${home.port}/`)).rejects.toBeInstanceOf(UnsafeUrl);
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
