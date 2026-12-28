// The extension in a real Chromium behind a sign-in proxy, from connecting and allowing a site to a page that tries to leave it. Skipped unless CORTEX_LIVE_CHROMIUM names a Chromium or Chrome for Testing binary; needs `bun run --cwd extension build`.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { websocket } from "hono/bun";
import { chromium } from "playwright-core";
import type { LiveServerMessage, ToolItem } from "@cortex/shared";
import { userBrowser } from "../../src/adapters/browser/user.ts";
import type { FakeReply } from "../../src/adapters/fake/model.ts";
import { rig, signIn, view } from "../helpers.ts";

type Tabs = { chrome: { tabs: { query(q: object): Promise<{ id: number; url: string; groupId: number }[]>; group(o: object): Promise<number>; ungroup(id: number): Promise<void> } } };
const executablePath = process.env.CORTEX_LIVE_CHROMIUM ?? "";
const EXTENSION = new URL("../../../extension/dist", import.meta.url).pathname;
const ends: (() => unknown)[] = [];
afterAll(async () => {
  for (const end of ends.reverse()) await end();
});

test.skipIf(!executablePath)(
  "a task works on the allowed site only: a link and a redirect never reach another, a new tab on one is closed, and a dropped connection or a closed Cortex tab resumes",
  async () => {
    const reached: string[] = [];
    const profile = mkdtempSync(join(tmpdir(), "cortex-chromium-"));
    ends.push(() => rmSync(profile, { recursive: true, force: true }));
    const [key, cert] = [join(profile, "key.pem"), join(profile, "cert.pem")];
    await Bun.$`openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=example.com -keyout ${key} -out ${cert}`.quiet();
    const site = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: { key: Bun.file(key), cert: Bun.file(cert) },
      fetch(req) {
        const host = req.headers.get("host")!.split(":")[0]!;
        const { pathname } = new URL(req.url);
        reached.push(host);
        if (pathname === "/away") return Response.redirect("https://other.example.org/redirected");
        const dialog = (name: string, z: number) =>
          `<div role="dialog" aria-modal="true" aria-label="${name}" style="position:fixed;inset:0;z-index:${z};background:white"><button>${name} button</button></div>`;
        if (pathname === "/dialogs") return new Response(dialog("Upper", 20) + dialog("Lower", 10), { headers: { "content-type": "text/html" } });
        // A layer the button draws over itself is still the button.
        const html = `<title>${host}</title><style>.layer { position: relative } .layer::after { content: ""; position: absolute; inset: 0 }</style><input aria-label="Name"><button class="layer" onclick="document.title = 'Clicked ' + event.isTrusted"><span>Save</span></button>
          <a href="https://other.example.org/">Leave</a> <a target="_blank" href="https://other.example.org/">New tab</a> <a target="_blank" href="/third">Same site</a> <div style="cursor:pointer" onclick="document.title = 'Row clicked'">Row</div><button style="position:fixed;bottom:0;left:0;width:100%;height:80px" onclick="document.title = 'Under the label'">Covered</button><iframe src="https://frame.example.net/"></iframe><iframe src="https://drive.example.com/"></iframe>`;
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

    const context = await chromium.launchPersistentContext(join(profile, "data"), {
      executablePath,
      headless: false,
      args: [
        "--headless=new",
        "--ignore-certificate-errors",
        // Without these, macOS asks for the keychain.
        "--use-mock-keychain",
        "--password-store=basic",
        `--load-extension=${EXTENSION}`,
        `--disable-extensions-except=${EXTENSION}`,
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
    const connect = async (connection?: string, url = cortex) => {
      const to = { url, name: "laptop", ...(connection ? { connection } : {}) };
      expect(await tell({ ask: "connect", cortex: to })).not.toHaveProperty("error");
    };
    await connect();
    for (let i = 0; i < 100 && !r.connections.list()[0]?.link?.online; i++) await Bun.sleep(50);
    const id = r.connections.list()[0]!.id;
    expect(r.connections.get(id)).toMatchObject({ name: "laptop", link: { online: true } });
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

    // A group left from before, and two tasks that open their first tab at once, still make one group.
    const groups = () =>
      popup.evaluate(async () => {
        type Groups = {
          chrome: {
            tabs: { query(q: object): Promise<{ id: number; groupId: number }[]>; group(o: object): Promise<number> };
            tabGroups: { query(q: object): Promise<unknown[]>; update(id: number, o: object): Promise<void> };
          };
        };
        const { tabs, tabGroups } = (globalThis as unknown as Groups).chrome;
        const before = (await tabGroups.query({ title: "Cortex" })).length;
        if (!before) await tabGroups.update(await tabs.group({ tabIds: [(await tabs.query({}))[0]!.id] }), { title: "Cortex", color: "grey" });
        return before;
      });
    expect(await groups()).toBe(0);
    await Promise.all(["one", "two"].map((task) => r.link.request(id, { op: "newTab", task })));
    expect(await groups()).toBe(1);
    for (const task of ["one", "two"]) await r.link.request(id, { op: "release", task });

    const task = r.store.createTask({ model: "fake", mode: "auto", browser: id });
    const step = async (args: Record<string, unknown>): Promise<ToolItem> => {
      replies.push({ text: "", calls: [{ tool: "user_browser", args }] });
      r.send(task.id, "Next");
      await r.runner.idle();
      return view(r.store, task.id).items.findLast((i): i is ToolItem => i.kind === "tool")!;
    };
    const open = () => step({ action: "open", url: "https://mail.example.com/" });
    const ref = (t: ToolItem, name: string) => `@${new RegExp(`"${name}"[^\\n]*?ref=(e\\d+)`).exec(t.output ?? "")?.[1]}`;

    expect(await open()).toMatchObject({ state: "waiting", target: { site: "mail.example.com" } });
    expect(await tell({ ask: "state" })).toMatchObject({ asks: ["mail.example.com"], always: [] });
    // Even a core that was taken over gets no further.
    const forced = async (url: string) => {
      const { tab } = await r.link.request<{ tab: number }>(id, { op: "newTab", task: "forced" });
      return r.link.request(id, { op: "command", task: "forced", tab, method: "Page.navigate", params: { url } });
    };
    await expect(forced("https://mail.example.com/")).rejects.toThrow("does not allow that site");
    await expect(forced(`${cortex}/settings`)).rejects.toThrow("does not allow that site");
    expect(reached).toEqual([]);
    // Another button in the popup leaves the waiting question's answer usable.
    const allow = popup.getByRole("button", { name: "Allow", exact: true });
    await tell({ ask: "allow", site: "drive.example.com", length: "always" });
    await allow.click({ trial: true, timeout: 3000 });
    await popup.getByRole("button", { name: "Remove drive.example.com" }).click();
    await allow.click({ trial: true, timeout: 3000 });

    const last = () => view(r.store, task.id).items.findLast((i): i is ToolItem => i.kind === "tool")!;
    await tell({ ask: "allow", site: "mail.example.com", length: "always" });
    for (let i = 0; i < 200 && last().state !== "ok"; i++) await Bun.sleep(50);
    let page = last();
    expect(page).toMatchObject({ state: "ok" });
    expect(page.output).not.toContain("drive.example.com");
    expect((await step({ action: "click", target: ref(page, "Save") })).output).toContain("Clicked true");
    // What is drawn on the page is there for the user and changes nothing for the task: what it covers can be clicked, it is not read, and a screenshot leaves it out.
    const drawn = context.pages().find((p) => p.url().includes("mail.example.com"))!;
    const marks = drawn.locator("html > div[aria-hidden]");
    expect(await marks.count()).toBe(1);
    const stop = popup.getByRole("button", { name: "Stop" });
    const shown = () => stop.waitFor({ timeout: 3000 });
    await shown();
    const covered = await step({ action: "click", target: ref(page, "Covered") });
    expect(covered.output).toContain("Under the label");
    expect(covered.output).not.toContain("Cortex is using");
    await marks.evaluate((e) => new MutationObserver(() => (e.ownerDocument.title = `hidden ${(e as HTMLElement).hidden || e.ownerDocument.title}`)).observe(e, { attributeFilter: ["hidden"] }));
    expect(await step({ action: "screenshot" })).toMatchObject({ state: "ok" });
    expect(await drawn.title()).toBe("hidden hidden true");
    // The pane shows the page and what a step changes, and can do nothing to it.
    const seen: LiveServerMessage[] = [];
    const pane = r.live.connect(task.id, (m: string) => {
      const x = JSON.parse(m) as LiveServerMessage;
      seen.push(x);
      if (x.type === "frame") pane.receive(JSON.stringify({ type: "ack", seq: x.seq }));
    });
    const frames = () => seen.filter((m) => m.type === "frame").length;
    const more = async (than: number) => {
      for (let i = 0; i < 100 && frames() <= than; i++) await Bun.sleep(50);
      expect(frames()).toBeGreaterThan(than);
    };
    await more(0);
    pane.receive(JSON.stringify({ type: "step", step: { kind: "open", url: "https://mail.example.com/pane" } }));
    const shownBefore = frames();
    page = await step({ action: "click", target: ref(page, "Save") });
    await more(shownBefore);
    expect(page.output).not.toContain("/pane");

    // A second tab leaves the first as it was; one the user takes back is not reported as a new one.
    expect((await step({ action: "open", url: "https://mail.example.com/second", new_tab: true })).output).toContain("a new tab, t2");
    expect((await step({ action: "tab" })).output).toMatch(/t1 · .*\nt2 \(in front\) · .*second/);
    expect((await step({ action: "close" })).output).toMatch(/Closed the tab\.[\s\S]*https:\/\/mail\.example\.com\/\n/);
    // The dialog in front is the one read, whatever the order in the page.
    expect((await step({ action: "open", url: "https://mail.example.com/dialogs" })).output).toContain("Upper button");
    page = await open();
    expect((await step({ action: "click", target: `@${/ref=(e\d+)\] clickable/.exec(page.output ?? "")?.[1]}` })).output).toContain("Row clicked");
    // A tab a click opened on the same site is the one read next.
    page = await step({ action: "read" });
    expect((await step({ action: "click", target: ref(page, "Same site") })).output).toMatch(/new tab, t\d[\s\S]*\/third/);
    await step({ action: "close" });
    await worker.evaluate(async () => {
      const { tabs } = (globalThis as unknown as Tabs).chrome;
      await tabs.ungroup((await tabs.query({})).find((t) => t.url.includes("mail.example.com") && t.groupId !== -1)!.id);
    });
    await Bun.sleep(1000);
    page = await open();
    expect(page.output).not.toContain("new tab,");
    // Taking a tab back in the popup leaves an always allowed site allowed.
    const [given] = await worker.evaluate(async () => (await (globalThis as unknown as Tabs).chrome.tabs.query({})).filter((t) => t.url.includes("mail.example.com") && t.groupId !== -1));
    await tell({ ask: "unshare", tab: given!.id });
    expect(await tell({ ask: "state", tab: given!.id })).toMatchObject({ shared: false, share: "mail.example.com", always: ["mail.example.com"] });
    page = await open();
    expect((await step({ action: "click", target: ref(page, "Leave") })).output).toContain("tried to go to https://other.example.org/");
    expect((await step({ action: "open", url: "https://mail.example.com/away" })).output).toContain("tried to go to https://other.example.org/redirected");
    expect(reached).not.toContain("other.example.org");
    // A new tab is closed as Chrome reports it, which may be after its first request left.
    page = await open();
    expect((await step({ action: "click", target: ref(page, "New tab") })).output).toContain("tried to go to https://other.example.org/");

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
    // The pane goes on after the connection dropped.
    const dropped = frames();
    page = await step({ action: "read" });
    await step({ action: "click", target: ref(page, "Save") });
    await more(dropped + 3);
    pane.close();

    await tell({ ask: "remove", site: "mail.example.com" });
    for (let i = 0; i < 100 && r.connections.get(id).link?.sites?.always.length; i++) await Bun.sleep(50);
    expect(await step({ action: "read" })).toMatchObject({ state: "error", output: expect.stringContaining("no longer allowed") });
    await expect(forced("https://mail.example.com/")).rejects.toThrow("does not allow that site");
    await tell({ ask: "allow", site: "mail.example.com", length: "always" });
    for (let i = 0; i < 100 && !r.connections.get(id).link?.sites?.always.length; i++) await Bun.sleep(50);
    await open();

    // A tab the user moves into the group is theirs to use with its site, until the user takes it out again.
    const mine = await context.newPage();
    await mine.goto("https://docs.example.com/mine");
    const move = (way: "in" | "out") =>
      popup.evaluate(async (way) => {
        const { tabs } = (globalThis as unknown as Tabs).chrome;
        const all = await tabs.query({});
        const tab = all.find((t) => t.url.endsWith("/mine"))!;
        if (way === "out") return tabs.ungroup(tab.id);
        await tabs.group({ tabIds: [tab.id], groupId: all.find((t) => t.groupId !== -1)!.groupId });
      }, way);
    const now = async (sites: string[]) => {
      for (let i = 0; i < 60 && r.connections.get(id).link?.sites?.now.join() !== sites.join(); i++) await Bun.sleep(50);
      expect(r.connections.get(id).link?.sites?.now).toEqual(sites);
    };
    expect((await step({ action: "tab" })).output).not.toContain("docs.example.com");
    await move("in");
    await now(["docs.example.com"]);
    expect((await step({ action: "tab" })).output).toContain("a1 (added by the user)");
    expect(await step({ action: "tab", target: "a1" })).toMatchObject({ state: "ok", output: expect.stringMatching(/user's own browser, laptop[\s\S]*docs\.example\.com\/mine/) });
    expect(await step({ action: "scroll" })).toMatchObject({ state: "ok" });
    // Where the user goes in a tab they added is not told until its site is allowed.
    await move("out");
    await now([]);
    await move("in");
    await now(["docs.example.com"]);
    await mine.goto("https://other.example.org/mine");
    expect((await step({ action: "tab" })).output).not.toContain("other.example.org");
    await mine.goto("https://docs.example.com/mine");
    expect(await step({ action: "tab", target: "a1" })).toMatchObject({ state: "ok" });
    // Closed by the task, a tab the user added is only given back, also after Chrome stopped the worker.
    const chrome = await context.browser()!.newBrowserCDPSession();
    const { targetInfos } = await chrome.send("Target.getTargets");
    await chrome.send("Target.closeTarget", { targetId: targetInfos.find((t) => t.type === "service_worker" && t.url === worker.url())!.targetId });
    expect(await step({ action: "close" })).toMatchObject({ state: "ok" });
    await now([]);
    expect(mine.isClosed()).toBe(false);
    await move("in");
    await now(["docs.example.com"]);
    expect(await step({ action: "tab", target: "a1" })).toMatchObject({ state: "ok" });
    await move("out");
    await now([]);
    expect(await step({ action: "read" })).toMatchObject({ state: "error" });
    expect(mine.isClosed()).toBe(false);
    await mine.close();

    // An open popup follows work as it ends and starts again.
    await r.link.request(id, { op: "rest", task: task.id });
    await stop.waitFor({ state: "hidden", timeout: 3000 });
    await open();
    await shown();
    // Switched off, the browser is offline to Cortex and a step waits.
    await stop.click();
    for (let i = 0; i < 100 && r.connections.get(id).link?.online; i++) await Bun.sleep(50);
    expect(
      await context
        .pages()
        .find((p) => p.url().includes("mail.example.com"))!
        .locator("html > div[aria-hidden]")
        .count(),
    ).toBe(0);
    const later = open();
    await Bun.sleep(500);
    expect(last().state).toBe("running");
    await tell({ ask: "switch", off: false });
    expect(await later).toMatchObject({ state: "ok" });

    // In a hand-over the user may go where the task may not, as to sign in; and a deleted task gives its tab back.
    expect(await step({ action: "handover", reason: "Sign in" })).toMatchObject({ state: "waiting" });
    const theirs = context.pages().find((p) => p.url().includes("mail.example.com"))!;
    await theirs.goto("https://login.example.net/");
    expect(reached).toContain("login.example.net");
    await r.lifecycle.delete({ tasks: [task.id] });
    await r.link.request(id, { op: "release", task: "forced" });
    const tabs = async () => ((await tell({ ask: "state" })) as { tabs: number }).tabs;
    for (let i = 0; i < 100 && (await tabs()); i++) await Bun.sleep(50);
    expect(await tabs()).toBe(0);

    // One that left for another Cortex has forgotten everything, like one reinstalled, and takes over the row it had, without the sites.
    await connect(undefined, `http://127.0.0.1:${port}`);
    for (let i = 0; i < 100 && r.connections.get(id).link?.online; i++) await Bun.sleep(50);
    await connect(id);
    for (let i = 0; i < 100 && !r.connections.get(id).link?.online; i++) await Bun.sleep(50);
    expect(r.connections.list()).toMatchObject([{ id, name: "laptop", link: { online: true } }]);
    expect(await tell({ ask: "state" })).toMatchObject({ connection: id, always: [], now: [] });
  },
  60_000,
);
