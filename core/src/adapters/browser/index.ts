// The browser port over the agent-browser CLI: a headless Chromium in core, one session per task, closed by the live view once nobody uses it, with a live view the user can drive.
// Every request the browser makes, subresources and page scripts included, goes through the egress proxy's address check.
import { servedName } from "../../net/fileNames.ts";
import { heldNote, type AgentStep, type Browser, type BrowserPage, type BrowserTab, type PageElement, type UserStep } from "../../ports/browser.ts";
import { openAddresses, webUrl } from "../../net/ssrf.ts";
import { startEgressProxy, type EgressProxy, type PickAddress } from "../../net/egressProxy.ts";

const LAUNCHER = Bun.resolveSync("agent-browser/bin/agent-browser.js", import.meta.dir);
const STEP_MS = 30_000;
// A status or list call answers at once; past this the daemon is stuck.
const CLI_MS = 10_000;
// What agent-browser says when a step's reply missed its wait.
const LATE_REPLY = "no response came back";
// The page size the agent works at; the user's own size applies only while they have control.
const VIEWPORT = ["1280", "720", "1"];
// One scroll step: most of the agent's viewport height, so a step never skips content.
const SCROLL_PX = "600";
// Frames are paced by the viewer's acks; the cap keeps a busy page from flooding a phone link.
const LIVE_QUERY = "?pacing=ack&maxFps=15";

type Step = { success: boolean; error: string | null; result?: Record<string, unknown> };

class BrowserFailed extends Error {}
class DialogOpen extends Error {}

const tabsOf = (s: Step | undefined): BrowserTab[] =>
  ((s?.result?.tabs ?? []) as { tabId: string; title?: string; url?: string; active?: boolean }[]).map((t) => ({ id: t.tabId, title: t.title ?? "", url: t.url ?? "", active: !!t.active }));
/** The commands a new tab is followed after; the others go to a tab or page of their own choosing. */
const OPENS_TABS = new Set(["click", "press"]);
/** A step whose reply did not come in time: it may or may not have run. */
class LateReply extends BrowserFailed {}

/** Drops nameless, ref-less generic wrappers from a snapshot and re-indents their children: layout divs with nothing to read or click. */
export function compactSnapshot(snapshot: string): string {
  const out: string[] = [];
  const removed: number[] = [];
  for (const line of snapshot.split("\n")) {
    const indent = line.length - line.trimStart().length;
    while (removed.length && indent <= removed[removed.length - 1]!) removed.pop();
    if (/^\s*- generic\s*$/.test(line)) {
      removed.push(indent);
      continue;
    }
    out.push(" ".repeat(Math.max(0, indent - 2 * removed.length)) + line.trimStart());
  }
  return out.join("\n");
}

/** Chromium flags that leave the proxy as the only way out: no proxy bypass for loopback, no QUIC, no WebRTC UDP, no DNS prefetch. */
const launchArgs = (proxyPort: number) => [
  `--proxy-server=http://127.0.0.1:${proxyPort}`,
  "--proxy-bypass-list=<-loopback>",
  "--disable-quic",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--dns-prefetch-disable",
];

/** A tab's name in agent-browser's commands. */
function tabId(id: string): string {
  if (!/^t\d+$/.test(id)) throw new BrowserFailed("A tab is named like t2; list the tabs to see them.");
  return id;
}

/** A browser that already runs, reached over CDP, in place of one launched here. */
export type Attach = {
  /** Called before each step; it may wait for the browser to be reachable. True when the session must start over, as in another browser. */
  before(session: string, signal: AbortSignal): Promise<boolean>;
  endpoint(session: string): string;
  allowed(session: string, url: string): boolean;
  /** The address a page was held from leaving for since the last call. */
  held(session: string): string | null;
  /** The failure to report for a step that failed, when the browser knows better than agent-browser. */
  failure(session: string, e: Error): Error;
  closed(session: string): void;
};

/**
 * `pick` decides which addresses the browser may reach; it defaults to the check in net/ssrf.ts.
 * `owner` names this install's sessions, so its sweep closes only its own and never another Cortex's on the same machine.
 */
export function agentBrowser(o: { pick?: PickAddress; executable?: string; owner?: string; attach?: Attach } = {}): Browser {
  const { attach } = o;
  const pick: PickAddress = o.pick ?? ((host) => openAddresses(host));
  let proxy: Promise<EgressProxy> | undefined;
  const seen = new Map<string, BrowserPage>();
  const elements = new Map<string, Record<string, PageElement>>();
  // The tabs each session had after its last step, so a tab a click opened is reported.
  const tabIds = new Map<string, Set<string>>();
  // agent-browser waits 30 s for each step's reply; a new session launches Chromium in a step of its own, so a slow start never fails the first real step.
  const launched = new Map<string, Promise<void>>();
  const mine = `cortex-${o.owner ?? process.pid}-`;
  const name = (session: string) => `${mine}${session}`;

  /** A command outside a batch, such as the session list or the stream's status, read as JSON. */
  async function cli(args: string[]): Promise<Record<string, unknown> | null> {
    const proc = Bun.spawn([process.execPath, LAUNCHER, ...args, "--json"], { stdout: "pipe", stderr: "pipe", signal: AbortSignal.timeout(CLI_MS) });
    const out = await new Response(proc.stdout).text();
    await proc.exited;
    try {
      const r = JSON.parse(out) as { success: boolean; data?: Record<string, unknown> };
      return r.success ? (r.data ?? {}) : null;
    } catch {
      return null;
    }
  }

  /** Throws, saying why, unless this is an http or https page on an allowed address, or the blank page. */
  async function assertAllowed(session: string, url: string): Promise<void> {
    if (url === "about:blank") return;
    if (attach) {
      if (!attach.allowed(session, url)) throw new BrowserFailed(`${url} is not on a site the user allows in their browser. Open it again to ask them.`);
      return;
    }
    const u = webUrl(url);
    await pick(u.hostname, Number(u.port || (u.protocol === "https:" ? 443 : 80)));
  }

  // Commands go through batch on stdin as JSON; typed text follows `--`, and the tool refuses references and keys that start with "-".
  // Sessions from an earlier core still point at its proxy, which is gone; they are closed before the first use.
  let swept: Promise<void> | undefined;
  const sweep = () =>
    (swept ??= (async () => {
      const list = ((await cli(["session", "list"]))?.sessions as string[] | undefined) ?? [];
      await Promise.all(list.filter((s) => s.startsWith(mine)).map((s) => cli(["--session", s, "close"])));
    })().catch(() => {}));

  async function batch(session: string, steps: string[][], signal: AbortSignal): Promise<Step[]> {
    if (!attach) return launchedBatch(session, steps, signal);
    if (await attach.before(session, signal)) {
      await forget(session);
      seen.delete(session);
      if (steps.some((s) => s.some((x) => /^@e\d+$/.test(x)))) throw new BrowserFailed("The user's browser restarted or was changed since the page was read. Read or open the page, then act.");
    }
    return launchedBatch(session, steps, signal).catch((e) => {
      if (signal.aborted || e instanceof DialogOpen) throw e;
      const held = attach.held(session);
      throw held ? new BrowserFailed(heldNote(held)) : attach.failure(session, e as Error);
    });
  }

  async function launchedBatch(session: string, steps: string[][], signal: AbortSignal): Promise<Step[]> {
    let launch = launched.get(session);
    if (!launch) {
      // Opening the browser again while it starts does nothing, so a late reply is asked once more; a second one means the daemon is stuck.
      launch = run(session, [["open"]], signal)
        .catch((e) => {
          if (signal.aborted || !(e instanceof LateReply)) throw e;
          return run(session, [["open"]], signal);
        })
        .then(() => {});
      const current = launch;
      launched.set(session, current);
      current.catch(() => launched.get(session) === current && launched.delete(session));
    }
    await launch;
    return run(session, steps, signal).catch((e) => {
      // Chromium may have gone (a crash, an out-of-memory kill), so the next step launches it again on its own.
      if (e instanceof LateReply) launched.delete(session);
      throw e;
    });
  }

  async function run(session: string, steps: string[][], signal: AbortSignal): Promise<Step[]> {
    await sweep();
    // A browser launched here goes out only through the proxy; an attached one is the user's own, on their network.
    const reach = attach ? [] : launchArgs((await (proxy ??= startEgressProxy(pick))).port);
    const late = AbortSignal.timeout(STEP_MS * steps.length);
    const proc = Bun.spawn([process.execPath, LAUNCHER, "--session", name(session), ...(attach ? ["--cdp", attach.endpoint(session)] : []), "batch", "--json", "--bail"], {
      stdin: new Blob([JSON.stringify(steps)]),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, AGENT_BROWSER_ARGS: reach.join("\n"), ...(o.executable ? { AGENT_BROWSER_EXECUTABLE_PATH: o.executable } : {}) },
      signal: AbortSignal.any([signal, late]),
    });
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    const fail = (message: string) => (late.aborted || message.includes(LATE_REPLY) ? new LateReply(message) : new BrowserFailed(message));
    let parsed: Step[];
    try {
      parsed = JSON.parse(out) as Step[];
    } catch {
      throw fail((err || out).trim().slice(0, 400) || `The browser did not answer (exit ${proc.exitCode}).`);
    }
    const failed = parsed.find((s) => !s.success);
    if (failed && parsed.some((s) => s.result?.dialogOpened)) throw new DialogOpen();
    if (failed) throw fail(failed.error || "The browser step failed.");
    return parsed;
  }

  /** Leaves a page the browser may not show, such as a file: or chrome: page or one of Cortex's own addresses the top frame landed on. */
  async function leaveIfRefused(session: string, page: BrowserPage, signal: AbortSignal) {
    const allowed = await assertAllowed(session, page.url).then(
      () => true,
      () => false,
    );
    if (allowed) return;
    await batch(session, [["open", "about:blank"]], signal).catch(() => {});
    throw new BrowserFailed(`The page went to ${page.url}, which the browser may not open${attach ? "" : ": only http and https addresses that are not internal to Cortex are allowed"}.`);
  }

  /** Approvals name the site of the page last seen, so after a step that failed or met a dialog it is the one in front, which the tab list gives even while a page hangs. */
  async function seeFront(session: string): Promise<void> {
    const r = await run(session, [["tab", "list"]], AbortSignal.timeout(CLI_MS)).catch(() => null);
    const front = tabsOf(r?.[0]).find((t) => t.active);
    if (front) seen.set(session, { url: front.url, title: front.title });
  }

  async function act(session: string, steps: string[][], signal: AbortSignal): Promise<BrowserPage> {
    try {
      return await perform(session, steps, signal);
    } catch (e) {
      const front = seeFront(session);
      // A stopped run does not wait for it.
      if (!signal.aborted) await front;
      throw e;
    }
  }

  /** Runs the steps, gives a navigation they started time to begin, then reads where the page ended up, in the new tab when a click or a key opened one. */
  async function perform(session: string, steps: string[][], signal: AbortSignal): Promise<BrowserPage> {
    let r: Step[];
    try {
      r = await batch(session, [...steps, ["wait", "300"], ["wait", "--load", "load"], ["tab", "list"], ["get", "url"], ["get", "title"]], signal);
    } catch (e) {
      if (e instanceof DialogOpen) return withDialog(session, signal);
      throw e;
    }
    const tabs = tabsOf(r.at(-3));
    const before = tabIds.get(session);
    tabIds.set(session, new Set(tabs.map((t) => t.id)));
    // A tab that took the place of ones the user closed or took back is no news.
    const fresh = before && tabs.some((t) => before.has(t.id)) ? tabs.filter((t) => !before.has(t.id)) : [];
    let opened = fresh.find((t) => t.active);
    // agent-browser follows a tab only when it opens while the click itself runs. One gone again by now leaves the step as it went.
    const late = fresh.at(-1);
    if (!opened && late && OPENS_TABS.has(steps[0]![0]!)) {
      try {
        await launchedBatch(session, [["tab", late.id]], signal);
        opened = late;
      } catch (e) {
        if (e instanceof DialogOpen) return { ...(await withDialog(session, signal)), newTab: late.id };
        if (signal.aborted || e instanceof LateReply) throw e;
      }
    }
    if (opened && !opened.active)
      try {
        r = await batch(
          session,
          [
            ["wait", "--load", "load"],
            ["get", "url"],
            ["get", "title"],
          ],
          signal,
        );
      } catch (e) {
        if (e instanceof DialogOpen) return { ...(await withDialog(session, signal)), newTab: opened.id };
        throw e;
      }
    const page: BrowserPage = { url: String(r.at(-2)?.result?.url ?? ""), title: String(r.at(-1)?.result?.title ?? ""), ...(opened ? { newTab: opened.id } : {}) };
    const held = attach?.held(session);
    if (held) page.held = held;
    await leaveIfRefused(session, page, signal);
    seen.set(session, page);
    return page;
  }

  /** A dialog blocks every other step, so the page stays where it was, with the dialog noted, until the agent answers it. */
  async function withDialog(session: string, signal: AbortSignal): Promise<BrowserPage> {
    await seeFront(session);
    const d = (await batch(session, [["dialog", "status"]], signal))[0]?.result ?? {};
    const page = { ...(seen.get(session) ?? { url: "", title: "" }), dialog: `${String(d.type ?? "")} dialog ("${String(d.message ?? "")}")`.trim() };
    seen.set(session, page);
    return page;
  }

  /** agent-browser's command for each agent step; references, options and keys never start with "-", which the tool refuses. */
  const stepArgs = (s: AgentStep): string[] => {
    switch (s.kind) {
      case "select":
        return ["select", s.target, "--", s.option];
      case "check":
        return [s.on ? "check" : "uncheck", s.target];
      case "hover":
        return ["hover", s.target];
      case "scroll":
        return ["scroll", s.direction, SCROLL_PX];
      case "wait":
        return ["wait", "--text", s.text];
      case "dialog":
        return s.accept ? ["dialog", "accept", ...(s.text ? [s.text] : [])] : ["dialog", "dismiss"];
      case "tab":
        return ["tab", tabId(s.id)];
      case "close":
        return ["tab", "close", ...(s.id ? [tabId(s.id)] : [])];
    }
  };

  async function user(session: string, step: UserStep, signal: AbortSignal): Promise<void> {
    switch (step.kind) {
      case "open":
        await assertAllowed(session, step.url);
        await act(session, [["open", step.url]], signal);
        return;
      case "back":
      case "forward":
      case "reload":
        await act(session, [[step.kind]], signal);
        return;
      case "tab":
        await act(session, [["tab", tabId(step.id)]], signal);
        return;
      case "text":
        await batch(session, [["keyboard", "inserttext", "--", step.text]], signal);
        return;
      case "viewport": {
        const size = (n: number, lo: number, hi: number) => String(Math.round(Math.min(hi, Math.max(lo, n))));
        await batch(session, [["set", "viewport", size(step.width, 320, 3840), size(step.height, 320, 2160), String(Math.min(3, Math.max(1, step.scale)))]], signal);
        return;
      }
      case "reset":
        await batch(session, [["set", "viewport", ...VIEWPORT]], signal);
    }
  }

  async function forget(session: string) {
    launched.delete(session);
    tabIds.delete(session);
    elements.delete(session);
    await cli(["--session", name(session), "close"]);
  }

  async function isOpen(session: string): Promise<boolean> {
    await sweep();
    return !!((await cli(["session", "list"]))?.sessions as string[] | undefined)?.includes(name(session));
  }

  return {
    async open(session, url, signal, newTab) {
      await assertAllowed(session, url);
      // With no browser open yet, the first tab is new anyway.
      return act(session, [...(newTab && launched.has(session) ? [["tab", "new"]] : []), ["open", url]], signal);
    },
    async snapshot(session, signal) {
      const r = await batch(
        session,
        [
          ["get", "url"],
          ["get", "title"],
          ["snapshot", "-c"],
        ],
        signal,
      );
      const page = { url: String(r[0]?.result?.url ?? ""), title: String(r[1]?.result?.title ?? "") };
      await leaveIfRefused(session, page, signal);
      seen.set(session, page);
      elements.set(session, (r[2]?.result?.refs ?? {}) as Record<string, PageElement>);
      const text = compactSnapshot(String(r[2]?.result?.snapshot ?? ""));
      // The loop caps the result and saves the rest to a file.
      return { page, text };
    },
    click: (session, target, signal) => act(session, [["click", target, ...(attach ? ["--human"] : [])]], signal),
    fill: (session, target, text, signal) => act(session, [["fill", target, "--", text]], signal),
    press: (session, key, signal) => act(session, [["press", key]], signal),
    back: (session, signal) => act(session, [["back"]], signal),
    step: (session, s, signal) => act(session, [stepArgs(s)], signal),
    async tabs(session, signal) {
      return tabsOf((await batch(session, [["tab", "list"]], signal))[0]);
    },
    async screenshot(session, file, signal) {
      await batch(session, [["screenshot", file]], signal);
    },
    // Base64, so the script is never read as flags or operands.
    async eval(session, script, signal) {
      const r = (await batch(session, [["eval", "-b", Buffer.from(script).toString("base64")]], signal))[0]?.result ?? {};
      return typeof r.unserializable === "string" ? r.unserializable : JSON.stringify(r.result ?? null);
    },
    upload: (session, target, file, signal) => act(session, [["upload", target, file]], signal),
    // The server's name comes from the download response's Content-Disposition, read from the network log.
    async download(session, target, file, signal) {
      const r = await batch(
        session,
        [
          ["network", "requests", "--clear"],
          ["download", target, file],
          ["network", "requests"],
        ],
        signal,
      );
      const requests = (r[2]?.result?.requests ?? []) as { responseHeaders?: Record<string, string> }[];
      const header = requests.map((q) => Object.entries(q.responseHeaders ?? {}).find(([k]) => k.toLowerCase() === "content-disposition")?.[1]).findLast((h) => h !== undefined);
      return { name: servedName(header) };
    },
    // The list is read first: asking a session that does not exist for its stream would start its daemon.
    async live(session) {
      if (!(await isOpen(session))) return null;
      const status = await cli(["--session", name(session), "stream", "status"]);
      return status?.connected && typeof status.port === "number" ? `ws://127.0.0.1:${status.port}/${LIVE_QUERY}` : null;
    },
    isOpen,
    element: (session, target) => elements.get(session)?.[target.replace(/^@/, "")] ?? null,
    user,
    lastPage: (session) => seen.get(session) ?? null,
    async close(session) {
      await forget(session);
      attach?.closed(session);
    },
  };
}
