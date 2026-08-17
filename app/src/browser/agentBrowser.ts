// Thin wrapper around the `agent-browser` CLI (npm package — must be on
// PATH inside the `app` container; see Dockerfile.app). Two distinct
// modes, chosen per call by the caller (tools/browser.ts) based on whether
// the session has real-browser mode on:
//   - real (--cdp <url>): attaches over CDP to a Chromium-based browser the
//     user launched with remote debugging enabled on the host. Explicit
//     per-session opt-in, always risk-checked (permissions/modes.ts) — it
//     reaches the user's own logged-in browser, so every action is
//     effectively the user's own action.
//   - isolated (no --cdp): agent-browser launches and drives its own
//     throwaway Chromium instance (baked into the image — see
//     Dockerfile.app). No access to the user's cookies/logins; ordinary
//     capability-gated tool behavior, same as workspace_exec.
// Neither mode is routed through `exec` (exec is for agent-authored shell
// with no secrets; the vault and this session's trust decisions live in
// `app`). This is the ONLY tool family that runs a local subprocess
// instead of going through exec's RPC — a deliberate, narrow exception, not
// a precedent for adding more.
import { lookup } from "node:dns/promises";
import { loadConfig } from "../config/load.ts";

export class BrowserError extends Error {}

const BIN = "agent-browser";
const DEFAULT_TIMEOUT_MS = 30_000;

// Rejects a value that could be smuggled in as a CLI flag instead of the
// plain positional argument it's meant to be (e.g. a selector of
// "--profile"). Applied to every model-supplied string reaching the
// subprocess.
function checkValue(value: string, label: string): string {
  if (value.startsWith("-")) throw new BrowserError(`${label} may not begin with "-": ${JSON.stringify(value)}`);
  return value;
}

// CDP's Host-header check only accepts "localhost" or a bare IP, so resolve hostnames (e.g. host.docker.internal) first.
async function cdpTarget(): Promise<string> {
  const cfg = await loadConfig();
  const rb = (cfg as { real_browser?: { cdp_host?: string; cdp_port?: number } }).real_browser ?? {};
  // cdp_host has no shipped default (config.toml deliberately leaves it for docker-compose
  // users to set) so "127.0.0.1" here is a real fallback, not config.toml's own value going
  // stale. cdp_port DOES ship a default (config.toml) — no separate hardcoded copy of it here.
  const host = rb.cdp_host ?? "127.0.0.1";
  if (!rb.cdp_port) throw new BrowserError("real_browser.cdp_port is not configured");
  const resolved = host === "localhost" || /^[\d.:]+$/.test(host) ? host : (await lookup(host)).address;
  return `http://${resolved}:${rb.cdp_port}`;
}

export type BrowserMode = "real" | "isolated";

// agent-browser runs one shared daemon per container; without --session
// every caller drives the SAME default tab. Scoping it to the Cortex
// session id keeps concurrent chats (isolated or real) from clobbering each
// other's page/navigation state — caught live: a second session's
// browser_read returned the FIRST session's page content before this fix.
async function run(
  sessionId: string,
  mode: BrowserMode,
  args: string[],
  opts: { timeoutMs?: number } = {}
): Promise<string> {
  const modeArgs = mode === "real" ? ["--cdp", await cdpTarget()] : [];
  const proc = Bun.spawn([BIN, "--session", `cortex-${sessionId}`, ...modeArgs, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });

  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timer = setTimeout(() => proc.kill(), timeoutMs);
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (exitCode !== 0) {
      throw new BrowserError((stderr || stdout).trim() || `agent-browser ${args.join(" ")} failed (exit ${exitCode})`);
    }
    return stdout.trim();
  } catch (err) {
    if (err instanceof BrowserError) throw err;
    throw new BrowserError(
      `agent-browser is not runnable (${err instanceof Error ? err.message : String(err)}) — ` +
        `is the "agent-browser" CLI installed and on PATH in the app container?`
    );
  } finally {
    clearTimeout(timer);
  }
}

async function runJson(
  sessionId: string,
  mode: BrowserMode,
  args: string[],
  opts: { timeoutMs?: number } = {}
): Promise<Record<string, unknown>> {
  const raw = await run(sessionId, mode, [...args, "--json"], opts);
  try {
    const parsed = JSON.parse(raw);
    return (parsed.data ?? parsed) as Record<string, unknown>;
  } catch {
    return { raw };
  }
}

// checkValue() alone is the flag-injection guard — a leading "-" is rejected before the value
// ever reaches the CLI. A "--" separator was tried too, but agent-browser's own arg parser
// doesn't honor GNU-style "--" end-of-options: for click/fill it took "--" itself as the
// selector, which is why every click was failing with "Element not found: --".
export async function openUrl(sessionId: string, mode: BrowserMode, url: string): Promise<string> {
  return run(sessionId, mode, ["open", checkValue(url, "url")], { timeoutMs: 6_000 });
}

export async function click(sessionId: string, mode: BrowserMode, selector: string): Promise<string> {
  return run(sessionId, mode, ["click", checkValue(selector, "selector")]);
}

export async function fill(sessionId: string, mode: BrowserMode, selector: string, text: string): Promise<string> {
  return run(sessionId, mode, ["fill", checkValue(selector, "selector"), checkValue(text, "text")]);
}

// Accessibility-tree snapshot of the current page — the "what's on screen"
// primitive the model reads before deciding a selector to click/fill.
export async function snapshot(sessionId: string, mode: BrowserMode): Promise<string> {
  return run(sessionId, mode, ["snapshot", "--compact"], { timeoutMs: 45_000 });
}

export async function screenshotPng(sessionId: string, mode: BrowserMode): Promise<Uint8Array> {
  const path = `/tmp/cortex-browser-screenshot-${crypto.randomUUID()}.png`;
  await run(sessionId, mode, ["screenshot", path], { timeoutMs: 45_000 });
  const file = Bun.file(path);
  const bytes = new Uint8Array(await file.arrayBuffer());
  await file.delete().catch(() => {});
  return bytes;
}

// Returns { port, enabled, ... } for this browser's live WebSocket stream —
// agent-browser streams by default once enabled, so this checks status
// first and only calls `enable` if genuinely off (calling `enable` twice
// errors "already enabled").
export async function ensureStream(sessionId: string, mode: BrowserMode): Promise<{ port?: number; enabled?: boolean }> {
  const status = await streamStatus(sessionId, mode);
  if (status.enabled) return status;
  return runJson(sessionId, mode, ["stream", "enable"]);
}

export async function streamStatus(sessionId: string, mode: BrowserMode): Promise<{ port?: number; enabled?: boolean }> {
  return runJson(sessionId, mode, ["stream", "status"]);
}
