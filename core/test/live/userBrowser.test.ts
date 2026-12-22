// The extension in a real Chromium behind a sign-in proxy, from connecting to a page that tries to leave the allowed site. Skipped unless CORTEX_LIVE_CHROMIUM names a Chromium or Chrome for Testing binary; needs `bun run --cwd extension build`.
import { afterAll, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { websocket } from "hono/bun";
import { chromium } from "playwright-core";
import type { ToolItem } from "@cortex/shared";
import { userBrowser } from "../../src/adapters/browser/user.ts";
import type { FakeReply } from "../../src/adapters/fake/model.ts";
import { rig, signIn, view } from "../helpers.ts";

const executablePath = process.env.CORTEX_LIVE_CHROMIUM ?? "";
const EXTENSION = new URL("../../../extension/dist", import.meta.url).pathname;
const ends: (() => unknown)[] = [];
afterAll(async () => {
  for (const end of ends.reverse()) await end();
});

test.skipIf(!executablePath)(
  "a task works on the allowed site only: a link, a redirect and a new tab never reach another, and a dropped connection or a closed Cortex tab resumes",
  async () => {
    const reached: string[] = [];
    const site = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        const host = req.headers.get("host")!.split(":")[0]!;
        const { pathname } = new URL(req.url);
        reached.push(host);
        if (pathname === "/away") return Response.redirect("http://other.example.org/redirected");
        const html = `<title>${host}</title><input aria-label="Name"><button onclick="document.title = 'Clicked ' + event.isTrusted">Save</button>
          <a href="http://other.example.org/">Leave</a> <a target="_blank" href="http://other.example.org/">New tab</a><iframe src="http://frame.example.net/"></iframe>`;
        return new Response(html, { headers: { "content-type": "text/html" } });
      },
    });
    ends.push(() => site.stop(true));

    const replies: FakeReply[] = [];
    const r = rig(() => replies.shift() ?? { text: "Done." }, { makeUserBrowser: (o) => userBrowser({ ...o, owner: `test${process.pid}` }) });
    // A sign-in proxy: nothing reaches core without its cookie.
    const listen = (port: number) =>
      Bun.serve({
        port,
        hostname: "127.0.0.1",
        idleTimeout: 0,
        fetch: (q, s) => (q.headers.get("cookie")?.includes("proxy=ok") ? r.api.fetch(q, { server: s }) : new Response("Sign in", { status: 401 })),
        websocket,
      });
    let core = listen(0);
    const port = core.port!;
    ends.push(r.close, () => core.stop(true));

    const profile = mkdtempSync(join(tmpdir(), "cortex-chromium-"));
    ends.push(() => rmSync(profile, { recursive: true, force: true }));
    // Chrome's question cannot be answered by a script, so the copy under test starts with the permission.
    const extension = join(profile, "extension");
    cpSync(EXTENSION, extension, { recursive: true });
    const manifest = join(extension, "manifest.json");
    writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, "utf8")), host_permissions: ["http://localhost/*", "http://127.0.0.1/*"] }));
    const context = await chromium.launchPersistentContext(join(profile, "data"), {
      executablePath,
      headless: false,
      args: [
        "--headless=new",
        // Without these, macOS asks for the keychain.
        "--use-mock-keychain",
        "--password-store=basic",
        `--load-extension=${extension}`,
        `--disable-extensions-except=${extension}`,
        `--host-resolver-rules=${["com", "org", "net"].map((d) => `MAP *.example.${d} 127.0.0.1:${site.port}`).join(", ")}`,
      ],
    });
    ends.push(() => context.close());
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker", { timeout: 10_000 }));
    const popup = await context.newPage();
    await popup.goto(new URL("popup.html", worker.url()).href);
    const tell = (m: object) => popup.evaluate((x) => (globalThis as unknown as { chrome: { runtime: { sendMessage(m: object): Promise<object> } } }).chrome.runtime.sendMessage(x), m);

    const cortex = `http://localhost:${port}`;
    const [name, ...value] = (await signIn(r)).cookie.split(";")[0]!.split("=");
    await context.addCookies([
      { name: name!, value: value.join("="), url: cortex, httpOnly: true, sameSite: "Lax" },
      { name: "proxy", value: "ok", url: cortex, httpOnly: true, sameSite: "Lax" },
    ]);
    const cortexTab = async () => {
      const p = await context.newPage();
      await p.goto(`${cortex}/api/health`);
      return p;
    };
    const first = await cortexTab();
    await popup.evaluate((asked) => (globalThis as unknown as { chrome: { storage: { session: { set(v: object): Promise<void> } } } }).chrome.storage.session.set({ asked }), {
      url: cortex,
      name: "laptop",
    });
    expect(await tell({ ask: "connect" })).not.toHaveProperty("error");
    for (let i = 0; i < 100 && !r.connections.list()[0]?.link?.online; i++) await Bun.sleep(50);
    const id = r.connections.list()[0]!.id;
    expect(r.connections.get(id)).toMatchObject({ name: "laptop", link: { online: true } });
    r.grants.give(id, "mail.example.com", "always", null);

    // A tab of another address, such as a Cortex the browser has left, is told to stop and does not take the connection.
    const stray = await context.newPage();
    await stray.goto(`http://127.0.0.1:${port}/`);
    await worker.evaluate(async (url) => {
      const { tabs, scripting } = (
        globalThis as unknown as { chrome: { tabs: { query(q: object): Promise<{ id: number; url: string }[]> }; scripting: { executeScript(o: object): Promise<unknown> } } }
      ).chrome;
      const tab = (await tabs.query({})).find((t) => t.url.startsWith(url))!;
      const speak = () => {
        const { runtime } = (globalThis as unknown as { chrome: { runtime: { connect(o: object): { postMessage(m: object): void; onMessage: { addListener(fn: (m: object) => void): void } } } } })
          .chrome;
        const p = runtime.connect({ name: "link" });
        p.onMessage.addListener((m) => (document.title += JSON.stringify(m)));
        p.postMessage({ type: "request", id: 1, body: { op: "newTab", task: "stray" } });
      };
      await scripting.executeScript({ target: { tabId: tab.id }, func: speak });
    }, `http://127.0.0.1:${port}`);
    await Bun.sleep(500);
    expect(await stray.title()).toBe('{"type":"stop"}');
    expect(r.connections.get(id).link?.online).toBe(true);
    await stray.close();

    const task = r.store.createTask({ model: "fake", mode: "auto", browser: id });
    const step = async (args: Record<string, unknown>): Promise<ToolItem> => {
      replies.push({ text: "", calls: [{ tool: "user_browser", args }] });
      r.send(task.id, "Next");
      await r.runner.idle();
      return view(r.store, task.id).items.findLast((i): i is ToolItem => i.kind === "tool")!;
    };
    const open = () => step({ action: "open", url: "http://mail.example.com/" });
    const ref = (t: ToolItem, name: string) => `@${new RegExp(`"${name}"[^\\n]*?ref=(e\\d+)`).exec(t.output ?? "")?.[1]}`;

    let page = await open();
    expect(page.state).toBe("ok");
    expect((await step({ action: "click", target: ref(page, "Save") })).output).toContain("Clicked true");
    expect((await step({ action: "click", target: ref(page, "Leave") })).output).toContain("tried to go to http://other.example.org/");
    expect((await step({ action: "open", url: "http://mail.example.com/away" })).output).toContain("tried to go to http://other.example.org/redirected");
    page = await open();
    expect((await step({ action: "click", target: ref(page, "New tab") })).output).toContain("tried to go to http://other.example.org/");
    expect(reached).not.toContain("other.example.org");

    core.stop(true);
    await Bun.sleep(500);
    const waiting = step({ action: "read" });
    await Bun.sleep(500);
    core = listen(port);
    expect(await waiting).toMatchObject({ state: "ok" });

    await cortexTab();
    await first.close();
    expect(await step({ action: "read" })).toMatchObject({ state: "ok" });
    expect(r.connections.list()).toHaveLength(1);

    // In a hand-over the user may go where the task may not, as to sign in; and a deleted task gives its tab back.
    expect(await step({ action: "handover", reason: "Sign in" })).toMatchObject({ state: "waiting" });
    const theirs = context.pages().find((p) => p.url().includes("mail.example.com"))!;
    await theirs.goto("http://login.example.net/");
    expect(reached).toContain("login.example.net");
    await r.lifecycle.deleteTask(task.id);
    const tabs = async () => ((await tell({ ask: "state" })) as { tabs: number }).tabs;
    for (let i = 0; i < 100 && (await tabs()); i++) await Bun.sleep(50);
    expect(await tabs()).toBe(0);
  },
  60_000,
);
