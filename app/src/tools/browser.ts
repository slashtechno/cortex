// Real-browser tool family — CDP-attach to the user's own logged-in
// browser. Explicit per-session opt-in (permissions/modes.ts's
// isRealBrowserActive); listed for every session (like every other tool)
// but refuses to execute with a clear message if this session hasn't
// enabled it, rather than being invisible-until-enabled — the model should
// be able to tell the user "enable real-browser mode to do this" instead of
// silently having no browser tools to reach for.
import { z } from "zod";
import type { ToolDef } from "../run/loop.ts";
import { currentSessionId } from "../run/context.ts";
import { isRealBrowserActive } from "../permissions/modes.ts";
import * as agentBrowser from "../browser/agentBrowser.ts";

function assertEnabled(): void {
  if (!isRealBrowserActive(currentSessionId())) {
    throw new Error(
      "Real-browser mode is not enabled for this session. Enable it from the chat page's browser panel first — " +
        "it attaches to your own logged-in browser via CDP, so it needs your explicit opt-in."
    );
  }
}

const openSchema = z.object({ url: z.string() });
const clickSchema = z.object({ selector: z.string() });
const fillSchema = z.object({ selector: z.string(), text: z.string() });

export const browserTools: ToolDef[] = [
  {
    name: "browser_open",
    description: "Navigate the real browser to a URL. Requires real-browser mode enabled for this session. Args: url (string).",
    inputSchema: openSchema,
    capability: "browser",
    execute: async (args: unknown) => {
      assertEnabled();
      const { url } = openSchema.parse(args);
      await agentBrowser.openUrl(url);
      return { status: "ok", url };
    },
  },
  {
    name: "browser_read",
    description: "Read an accessibility-tree snapshot of the current page (what's visible, with selectors/refs to act on).",
    inputSchema: z.object({}),
    capability: "browser",
    execute: async () => {
      assertEnabled();
      return { snapshot: await agentBrowser.snapshot() };
    },
  },
  {
    name: "browser_click",
    description: "Click an element by CSS selector, XPath, or an @eN ref from browser_read. Args: selector (string).",
    inputSchema: clickSchema,
    capability: "browser",
    execute: async (args: unknown) => {
      assertEnabled();
      const { selector } = clickSchema.parse(args);
      await agentBrowser.click(selector);
      return { status: "ok" };
    },
  },
  {
    name: "browser_fill",
    description: "Clear and fill an input by CSS selector, XPath, or ref. Args: selector (string), text (string).",
    inputSchema: fillSchema,
    capability: "browser",
    execute: async (args: unknown) => {
      assertEnabled();
      const { selector, text } = fillSchema.parse(args);
      await agentBrowser.fill(selector, text);
      return { status: "ok" };
    },
  },
  {
    name: "browser_screenshot",
    description: "Take a screenshot of the current page. Returns base64-encoded PNG bytes.",
    inputSchema: z.object({}),
    capability: "browser",
    execute: async () => {
      assertEnabled();
      const png = await agentBrowser.screenshotPng();
      return { mimeType: "image/png", base64: Buffer.from(png).toString("base64") };
    },
  },
];
