// The browser's egress proxy: every request is checked and sent to the checked address; a refused address is never reached.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "node:net";
import { agentBrowser } from "../src/adapters/browser/index.ts";
import { startEgressProxy, type PickAddress } from "../src/net/egressProxy.ts";
import { openAddresses } from "../src/net/ssrf.ts";

// A second server stands for an internal service; it counts every request that reaches it.
let internalHits = 0;
const internal = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => (internalHits++, new Response("internal")) });
const B = internal.port;

const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/redirect") return Response.redirect(`http://127.0.0.1:${B}/redirected`, 302);
    if (path === "/page")
      return new Response(
        `<!doctype html><title>Site</title><h1>Site page</h1><img src="http://127.0.0.1:${B}/img"><iframe src="http://rebind.test:${B}/frame"></iframe>
         <script>fetch("http://127.0.0.1:${B}/fetch").catch(() => {}); fetch("http://localhost:${B}/fetch2").catch(() => {}); try { new WebSocket("ws://127.0.0.1:${B}/ws"); } catch {}</script>`,
        { headers: { "content-type": "text/html" } },
      );
    if (path === "/files") return new Response(`<!doctype html><title>Files</title><a href="/report">Report</a><input type="file" aria-label="Attach">`, { headers: { "content-type": "text/html" } });
    if (path === "/report") return new Response("report body", { headers: { "content-disposition": 'attachment; filename="report 1.txt"' } });
    return new Response(`hello from ${req.headers.get("host")}`);
  },
});
const A = site.port;

// site.test stands for a public site: the test lets exactly it through, pinned to the fixture. rebind.test resolves to loopback.
const resolve = async (host: string) => (host === "rebind.test" ? ["127.0.0.1"] : host === "public.test" ? ["1.1.1.1"] : []);
const pick: PickAddress = async (host, port) => (host === "site.test" && port === A ? ["127.0.0.1"] : openAddresses(host, resolve));

const proxy = await startEgressProxy(pick);
const via = { proxy: `http://127.0.0.1:${proxy.port}` };
afterAll(() => (proxy.close(), site.stop(true), internal.stop(true)));

/** Sends one CONNECT and returns the proxy's status line, then the tunnel's answer to a plain GET. */
function tunnel(target: string): Promise<string> {
  return new Promise((ok, fail) => {
    const s = connect(proxy.port, "127.0.0.1", () => s.write(`CONNECT ${target} HTTP/1.1\r\nhost: ${target}\r\n\r\n`));
    let buf = "";
    s.on("data", (d) => {
      buf += d.toString();
      if (buf.startsWith("HTTP/1.1 200") && buf.endsWith("\r\n\r\n")) s.write(`GET / HTTP/1.1\r\nhost: site.test\r\nconnection: close\r\n\r\n`);
    });
    s.on("end", () => ok(buf));
    s.on("error", fail);
  });
}

test("addresses: a name resolving to loopback is refused, a public one gives the address to connect to", async () => {
  await expect(openAddresses("rebind.test", resolve)).rejects.toThrow("does not open");
  await expect(openAddresses("nowhere.test", resolve)).rejects.toThrow("Can't find");
  await expect(openAddresses("[::ffff:127.0.0.1]", resolve)).rejects.toThrow();
  await expect(openAddresses("169.254.169.254", resolve)).rejects.toThrow();
  expect(await openAddresses("public.test", resolve)).toEqual(["1.1.1.1"]);
  // IPv4 first, since many hosts have no IPv6 route; every address is still checked.
  expect(await openAddresses("dual.test", async () => ["2606:4700::1111", "1.0.0.1"])).toEqual(["1.0.0.1", "2606:4700::1111"]);
  await expect(openAddresses("mixed.test", async () => ["1.0.0.1", "::1"])).rejects.toThrow();
});

test("the proxy forwards an allowed host to its checked address and refuses the rest without reaching them", async () => {
  const before = internalHits;
  expect(await (await fetch(`http://site.test:${A}/x`, via)).text()).toBe(`hello from site.test:${A}`);
  for (const url of [`http://127.0.0.1:${B}/`, `http://localhost:${B}/`, `http://rebind.test:${B}/`, `http://[::1]:${B}/`]) expect((await fetch(url, via)).status).toBe(403);
  // A redirect to an internal address is followed through the proxy, which refuses it.
  expect((await fetch(`http://site.test:${A}/redirect`, via)).status).toBe(403);
  expect(await tunnel(`127.0.0.1:${B}`)).toStartWith("HTTP/1.1 403");
  expect(await tunnel(`rebind.test:${B}`)).toStartWith("HTTP/1.1 403");
  expect(await tunnel(`site.test:${A}`)).toContain(`hello from site.test`);
  // A target is only host and port: an allowed host with a user name, a path or no port is still refused.
  for (const t of [`user@site.test:${A}`, `site.test:${A}/x`, "site.test"]) expect(await tunnel(t)).toStartWith("HTTP/1.1 403");
  expect(internalHits).toBe(before);
});

const CHROME = [process.env.AGENT_BROWSER_EXECUTABLE_PATH, "/usr/bin/chromium", "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(
  (p) => p && existsSync(p),
);

test.skipIf(!CHROME)(
  "a real browser reaches the allowed site but none of its images, scripts, frames, sockets or redirects reach an internal address",
  async () => {
    const b = agentBrowser({ pick, ...(CHROME ? { executable: CHROME } : {}) });
    const s = `egress-${process.pid}`;
    const signal = AbortSignal.timeout(90_000);
    try {
      const before = internalHits;
      expect(await b.open(s, `http://site.test:${A}/page`, signal)).toEqual({ url: `http://site.test:${A}/page`, title: "Site" });
      expect((await b.snapshot(s, signal)).text).toContain("Site page");
      await expect(b.open(s, `http://site.test:${A}/redirect`, signal)).rejects.toThrow("may not open");
      await expect(b.open(s, `http://rebind.test:${B}/`, signal)).rejects.toThrow("internal address");
      await expect(b.open(s, `http://nowhere.test:${A}/`, signal)).rejects.toThrow("Can't find nowhere.test");
      await expect(b.open(s, "file:///etc/passwd", signal)).rejects.toThrow("Only http and https");
      await Bun.sleep(500);
      expect(internalHits).toBe(before);
    } finally {
      await b.close(s);
    }
  },
  120_000,
);

test.skipIf(!CHROME)(
  "a real browser runs a script, sets a file input, and downloads through the proxy under the server's name",
  async () => {
    const b = agentBrowser({ pick, ...(CHROME ? { executable: CHROME } : {}) });
    const s = `files-${process.pid}`;
    const signal = AbortSignal.timeout(90_000);
    const dir = mkdtempSync(join(tmpdir(), "cortex-files-"));
    try {
      await b.open(s, `http://site.test:${A}/files`, signal);
      expect(await b.eval(s, "({ title: document.title })", signal)).toBe('{"title":"Files"}');
      const refs = (await b.snapshot(s, signal)).text;
      const ref = (name: string) => `@${refs.match(new RegExp(`"${name}"[^\\n]*\\[ref=(e\\d+)\\]`))![1]}`;
      writeFileSync(join(dir, "cv.txt"), "cv");
      await b.upload(s, ref("Attach"), join(dir, "cv.txt"), signal);
      expect(await b.eval(s, "document.querySelector('input').files[0].name", signal)).toBe('"cv.txt"');
      // site.test resolves only through the proxy, so the file arriving shows the download went through it.
      expect(await b.download(s, ref("Report"), join(dir, "got"), signal)).toEqual({ name: "report 1.txt" });
      expect(await Bun.file(join(dir, "got")).text()).toBe("report body");
    } finally {
      await b.close(s);
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120_000,
);
