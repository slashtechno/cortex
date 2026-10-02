// Same tool names drive either an isolated throwaway Chromium (default) or, if the session's
// real-browser toggle is on, the user's own logged-in browser over CDP (permissions/tiers.ts).
// The isolated browser has no login state and is disposable, so it's trust: "sandboxed" by
// default; dynamicTrust escalates to "egress" (classified per call) only while the real, logged-
// in browser is active — the risk is the identity/consequence of driving the user's own session,
// not "using a browser" per se.
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { ToolDef } from "../run/loop.ts";
import { currentSessionId } from "../run/context.ts";
import { browserModeFor, isRealBrowserActive } from "../permissions/tiers.ts";
import * as agentBrowser from "../browser/agentBrowser.ts";
import { writeSessionFile } from "../sessionData/store.ts";
import { compactSnapshot } from "../browser/snapshotCompact.ts";

function currentMode() {
  return browserModeFor(currentSessionId());
}

async function trustForRealBrowser(sessionId: string) {
  return isRealBrowserActive(sessionId) ? ("egress" as const) : ("sandboxed" as const);
}

const openSchema = z.object({ url: z.string() });
const clickSchema = z.object({ selector: z.string() });
const fillSchema = z.object({ selector: z.string(), text: z.string() });
const takeoverSchema = z.object({ reason: z.string() });

export const browserTools: ToolDef[] = [
  {
    name: "browser_open",
    description:
      "Navigate to a URL. Uses this session's own isolated browser by default (no login state), or your real " +
      "logged-in browser if real-browser mode is enabled. Args: url (string).",
    inputSchema: openSchema,
    trust: "sandboxed",
    dynamicTrust: trustForRealBrowser,
    execute: async (args: unknown) => {
      const { url } = openSchema.parse(args);
      await agentBrowser.openUrl(currentSessionId(), currentMode(), url);
      return { status: "ok", url };
    },
  },
  {
    name: "browser_read",
    description: "Read an accessibility-tree snapshot of the current page (what's visible, with selectors/refs to act on).",
    inputSchema: z.object({}),
    trust: "sandboxed",
    dynamicTrust: trustForRealBrowser,
    execute: async () => {
      return { snapshot: compactSnapshot(await agentBrowser.snapshot(currentSessionId(), currentMode())) };
    },
  },
  {
    name: "browser_click",
    description: "Click an element by CSS selector, XPath, or an @eN ref from browser_read. Args: selector (string).",
    inputSchema: clickSchema,
    trust: "sandboxed",
    dynamicTrust: trustForRealBrowser,
    execute: async (args: unknown) => {
      const { selector } = clickSchema.parse(args);
      await agentBrowser.click(currentSessionId(), currentMode(), selector);
      return { status: "ok" };
    },
  },
  {
    name: "browser_fill",
    description: "Clear and fill an input by CSS selector, XPath, or ref. Args: selector (string), text (string).",
    inputSchema: fillSchema,
    trust: "sandboxed",
    dynamicTrust: trustForRealBrowser,
    execute: async (args: unknown) => {
      const { selector, text } = fillSchema.parse(args);
      await agentBrowser.fill(currentSessionId(), currentMode(), selector, text);
      return { status: "ok" };
    },
  },
  {
    name: "browser_screenshot",
    description:
      "Screenshot the current page. Without vision support, use browser_read for page text " +
      "instead, or browser_request_takeover if a human needs to look.",
    inputSchema: z.object({}),
    trust: "sandboxed",
    dynamicTrust: trustForRealBrowser,
    execute: async () => {
      const sessionId = currentSessionId();
      const png = await agentBrowser.screenshotPng(sessionId, currentMode());
      const relPath = `screenshots/${randomUUID()}.png`;
      await writeSessionFile(sessionId, relPath, Buffer.from(png));
      return { mimeType: "image/png", relPath };
    },
  },
  {
    name: "browser_request_takeover",
    description:
      "Pause and hand the browser to the session owner — for a CAPTCHA, login wall, 2FA, payment step, or " +
      "anything only a human can do or should decide. Use proactively, not as a last resort. The run stays " +
      "paused until they resume it; call browser_read again afterward to see what changed. Args: reason " +
      "(string) — shown to the human, e.g. \"CAPTCHA on checkout\".",
    inputSchema: takeoverSchema,
    trust: "sandboxed",
    alwaysRequiresHuman: true,
    execute: async (args: unknown) => {
      takeoverSchema.parse(args);
      return { status: "resumed" };
    },
  },
];
