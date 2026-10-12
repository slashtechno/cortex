// Wrapper around the `agent-browser` CLI (must be on PATH in the `app` container). The caller
// (tools/browser.ts) picks a mode per call:
//   real (--cdp <url>): drives a Chromium the user launched with remote debugging, so every
//     action is the user's own logged-in session. Per-chat opt-in; its calls ask for approval.
//   isolated: agent-browser launches its own throwaway Chromium with no logins.
// This is the only tool family that runs a local subprocess in `app` instead of going through the box,
// because the live view bridges to it from here.
import { lookup } from "node:dns/promises";
import { loadConfig } from "../config/load.ts";
import { runProcess } from "../lib/proc.ts";

export class BrowserError extends Error {}

const BIN = "agent-browser";
const DEFAULT_TIMEOUT_MS = 30_000;

// Rejects a selector or URL that would be parsed as a CLI flag (e.g. "--profile"). Typed text is
// exempt: fill() sends it through batch stdin, which does no flag parsing.
function checkValue(value: string, label: string): string {
  if (value.startsWith("-")) throw new BrowserError(`${label} may not begin with "-": ${JSON.stringify(value)}`);
  return value;
}

// CDP's Host-header check only accepts "localhost" or a bare IP, so resolve hostnames (e.g. host.docker.internal) first.
export async function cdpTarget(): Promise<string> {
  const cfg = await loadConfig();
  const rb = cfg.real_browser ?? {};
  // cdp_host has no config.toml default, so this is the real fallback; cdp_port ships one.
  const host = rb.cdp_host ?? "127.0.0.1";
  if (!rb.cdp_port) throw new BrowserError("real_browser.cdp_port is not configured");
  const resolved = host === "localhost" || /^[\d.:]+$/.test(host) ? host : (await lookup(host)).address;
  return `http://${resolved}:${rb.cdp_port}`;
}

type BrowserMode = "real" | "isolated";

// agent-browser runs one daemon per container; --session scopes each Cortex session to its own
// tab so concurrent chats do not navigate each other's pages.
async function run(sessionId: string, mode: BrowserMode, args: string[], opts: { timeoutMs?: number; stdin?: string } = {}): Promise<string> {
  const modeArgs = mode === "real" ? ["--cdp", await cdpTarget()] : [];
  let result;
  try {
    result = await runProcess([BIN, "--session", `cortex-${sessionId}`, ...modeArgs, ...args], {
      timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      stdin: opts.stdin,
    });
  } catch (err) {
    throw new BrowserError(
      `agent-browser is not runnable (${err instanceof Error ? err.message : String(err)}) — ` +
        `is the "agent-browser" CLI installed and on PATH in the app container?`
    );
  }
  if (result.code !== 0) {
    throw new BrowserError((result.stderr || result.stdout).trim() || `agent-browser ${args.join(" ")} failed (exit ${result.code})`);
  }
  return result.stdout.trim();
}

async function runJson(sessionId: string, mode: BrowserMode, args: string[], opts: { timeoutMs?: number } = {}): Promise<Record<string, unknown>> {
  const raw = await run(sessionId, mode, [...args, "--json"], opts);
  try {
    const parsed = JSON.parse(raw);
    return (parsed.data ?? parsed) as Record<string, unknown>;
  } catch {
    return { raw };
  }
}

// agent-browser has no "--" end-of-options support, so checkValue() is the flag-injection guard.
export async function openUrl(sessionId: string, mode: BrowserMode, url: string): Promise<string> {
  return run(sessionId, mode, ["open", checkValue(url, "url")], { timeoutMs: 6_000 });
}

export async function click(sessionId: string, mode: BrowserMode, selector: string): Promise<string> {
  return run(sessionId, mode, ["click", checkValue(selector, "selector")]);
}

// The text goes through `batch` on stdin as JSON, so a value like "-5" or "--profile" is never
// parsed as a flag. A failed step is reported in the JSON, not the exit code.
export async function fill(sessionId: string, mode: BrowserMode, selector: string, text: string): Promise<string> {
  const out = await run(sessionId, mode, ["batch", "--json"], { stdin: JSON.stringify([["fill", checkValue(selector, "selector"), text]]) });
  let steps: { success?: boolean; error?: string | null }[];
  try {
    steps = JSON.parse(out);
  } catch {
    throw new BrowserError(`unexpected agent-browser output: ${out.slice(0, 200)}`);
  }
  const failed = steps.find((step) => step.success === false);
  if (failed) throw new BrowserError(failed.error || "fill failed");
  return "Done";
}

// Accessibility tree of the current page; the model reads it to choose a selector.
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

// Ends the chat's browser session if it has one; closing a session that never opened would start a browser for nothing.
export async function closeSession(sessionId: string): Promise<void> {
  try {
    const open = await run(sessionId, "isolated", ["session", "list"], { timeoutMs: 10_000 });
    if (open.includes(`cortex-${sessionId}`)) await run(sessionId, "isolated", ["close"], { timeoutMs: 10_000 });
  } catch {}
}

// Returns this browser's live WebSocket stream info. Checks status first because enabling twice errors.
export async function ensureStream(sessionId: string, mode: BrowserMode): Promise<{ port?: number; enabled?: boolean }> {
  const status = await streamStatus(sessionId, mode);
  if (status.enabled) return status;
  return runJson(sessionId, mode, ["stream", "enable"]);
}

async function streamStatus(sessionId: string, mode: BrowserMode): Promise<{ port?: number; enabled?: boolean }> {
  return runJson(sessionId, mode, ["stream", "status"]);
}
