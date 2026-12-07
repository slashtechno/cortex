// The browser port over the agent-browser CLI: a headless Chromium in core, one session per task, closed after 10 idle minutes.
// Every request the browser makes, subresources and page scripts included, goes through the egress proxy's address check.
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, BrowserPage } from "../../ports/browser.ts";
import { publicAddress } from "../../net/ssrf.ts";
import { startEgressProxy, type EgressProxy, type PickAddress } from "./egressProxy.ts";

export { startEgressProxy, type PickAddress } from "./egressProxy.ts";

const LAUNCHER = Bun.resolveSync("agent-browser/bin/agent-browser.js", import.meta.dir);
const STEP_MS = 30_000;

type Step = { success: boolean; error: string | null; result?: Record<string, unknown> };

class BrowserFailed extends Error {}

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

/** `pick` decides which addresses the browser may reach; it defaults to public addresses only. */
export function agentBrowser(o: { pick?: PickAddress; executable?: string } = {}): Browser {
  const pick: PickAddress = o.pick ?? ((host) => publicAddress(host));
  let proxy: Promise<EgressProxy> | undefined;

  /** Only http and https pages on allowed addresses, plus the blank page. */
  async function allowed(url: string): Promise<boolean> {
    if (url === "about:blank") return true;
    const u = URL.canParse(url) ? new URL(url) : null;
    if (!u || (u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password) return false;
    return pick(u.hostname, Number(u.port || (u.protocol === "https:" ? 443 : 80))).then(
      () => true,
      () => false,
    );
  }

  // Commands go through batch on stdin as JSON; typed text follows `--`, and the tool refuses references and keys that start with "-".
  async function batch(session: string, steps: string[][], signal: AbortSignal): Promise<Step[]> {
    proxy ??= startEgressProxy(pick);
    const { port } = await proxy;
    const proc = Bun.spawn([process.execPath, LAUNCHER, "--session", `cortex-${session}`, "--idle-timeout", "10m", "batch", "--json", "--bail"], {
      stdin: new Blob([JSON.stringify(steps)]),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, AGENT_BROWSER_ARGS: launchArgs(port).join("\n"), ...(o.executable ? { AGENT_BROWSER_EXECUTABLE_PATH: o.executable } : {}) },
      signal: AbortSignal.any([signal, AbortSignal.timeout(STEP_MS * steps.length)]),
    });
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    let parsed: Step[];
    try {
      parsed = JSON.parse(out) as Step[];
    } catch {
      throw new BrowserFailed((err || out).trim().slice(0, 400) || `The browser did not answer (exit ${proc.exitCode}).`);
    }
    const failed = parsed.find((s) => !s.success);
    if (failed) throw new BrowserFailed(failed.error || "The browser step failed.");
    return parsed;
  }

  /** Leaves a page the browser may not show, such as a file: or chrome: page or a private address the top frame landed on. */
  async function leaveIfRefused(session: string, page: BrowserPage, signal: AbortSignal) {
    if (await allowed(page.url)) return;
    await batch(session, [["open", "about:blank"]], signal).catch(() => {});
    throw new BrowserFailed(`The page went to ${page.url}, which the browser may not open: only public http and https addresses are allowed.`);
  }

  /** Runs the steps, gives a navigation they started time to begin, then reads where the page ended up. */
  async function act(session: string, steps: string[][], signal: AbortSignal): Promise<BrowserPage> {
    const r = await batch(session, [...steps, ["wait", "300"], ["wait", "--load", "load"], ["get", "url"], ["get", "title"]], signal);
    const page = { url: String(r.at(-2)?.result?.url ?? ""), title: String(r.at(-1)?.result?.title ?? "") };
    await leaveIfRefused(session, page, signal);
    return page;
  }

  return {
    async open(session, url, signal) {
      if (!(await allowed(url))) throw new BrowserFailed(`${url} is not a public http or https address, so the browser may not open it.`);
      return act(session, [["open", url]], signal);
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
      const text = compactSnapshot(String(r[2]?.result?.snapshot ?? ""));
      // The loop caps the result and saves the rest to a file.
      return { page, text };
    },
    click: (session, target, signal) => act(session, [["click", target]], signal),
    fill: (session, target, text, signal) => act(session, [["fill", target, "--", text]], signal),
    press: (session, key, signal) => act(session, [["press", key]], signal),
    back: (session, signal) => act(session, [["back"]], signal),
    async screenshot(session, signal) {
      // agent-browser writes the image to a path; it is read once and removed.
      const path = join(tmpdir(), `cortex-shot-${crypto.randomUUID()}.png`);
      try {
        await batch(session, [["screenshot", path]], signal);
        return await Bun.file(path).bytes();
      } finally {
        await rm(path, { force: true });
      }
    },
    async close(session) {
      await batch(session, [["close"]], AbortSignal.timeout(10_000)).catch(() => {});
    },
  };
}
