// The same tools drive an isolated throwaway Chromium (no login state) or, when the chat's real-browser switch is on,
// the user's own browser over CDP. The real browser asks like any other change made on the user's behalf.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import * as agentBrowser from "../../browser/agentBrowser.ts";
import { browserModeFor, isRealBrowserActive } from "../../browser/mode.ts";
import { compactSnapshot } from "../../browser/snapshotCompact.ts";
import type { ToolSpec } from "../toolSpec.ts";

const tool = <S extends z.ZodTypeAny>(spec: ToolSpec<S> & { summary: string | ((args: z.infer<S>) => string) }): ToolSpec => {
  const { summary, ...rest } = spec;
  return { ...rest, gate: realBrowserGate(summary) } as ToolSpec;
};

const mode = (sessionId: string) => browserModeFor(sessionId);

// The isolated browser holds no login state and never asks. The real one is the user's own session.
const realBrowserGate = (summary: string | ((args: never) => string)): ToolSpec["gate"] => (args, { sessionId }) =>
  isRealBrowserActive(sessionId) ? { kind: "connection-write", summary: typeof summary === "function" ? summary(args as never) : summary, args } : null;

const openSchema = z.object({ url: z.string().describe("The page to open") });
const clickSchema = z.object({ selector: z.string().describe("CSS selector, XPath, or an @eN ref from browser_read") });
const fillSchema = z.object({ selector: z.string().describe("CSS selector, XPath, or an @eN ref from browser_read"), text: z.string().describe("The text to enter") });
const emptySchema = z.object({});
const takeoverSchema = z.object({ reason: z.string().describe("What the user needs to do") });

export const browserTools: ToolSpec[] = [
  tool({
    name: "browser_open",
    description: "Navigate to a URL in this chat's browser: an isolated one with no login state, or the user's real browser when real-browser mode is on.",
    schema: openSchema,
    summary: (a) => `Open ${a.url} in your browser`,
    run: async (a, ctx) => {
      await agentBrowser.openUrl(ctx.sessionId, mode(ctx.sessionId), a.url);
      return { text: `Opened ${a.url}. Call browser_read to see the page.` };
    },
  }),
  tool({
    name: "browser_read",
    description: "Read an accessibility-tree snapshot of the current page: what is visible, with selectors and @eN refs to act on.",
    schema: emptySchema,
    summary: "Read the current page",
    run: async (_a, ctx) => ({ text: compactSnapshot(await agentBrowser.snapshot(ctx.sessionId, mode(ctx.sessionId))) }),
  }),
  tool({
    name: "browser_click",
    description: "Click an element. Returns no page content; call browser_read to see the result.",
    schema: clickSchema,
    summary: (a) => `Click ${a.selector} in your browser`,
    run: async (a, ctx) => {
      await agentBrowser.click(ctx.sessionId, mode(ctx.sessionId), a.selector);
      return { text: "Clicked." };
    },
  }),
  tool({
    name: "browser_fill",
    description: "Clear an input and type into it. Returns no page content; call browser_read to see the result.",
    schema: fillSchema,
    summary: (a) => `Type into ${a.selector} in your browser`,
    run: async (a, ctx) => {
      await agentBrowser.fill(ctx.sessionId, mode(ctx.sessionId), a.selector, a.text);
      return { text: "Filled." };
    },
  }),
  tool({
    name: "browser_screenshot",
    description: "Screenshot the current page into the chat folder and show it in the chat. Without vision support, read the page with browser_read instead.",
    schema: emptySchema,
    summary: "Take a screenshot of your browser",
    run: async (_a, ctx) => {
      const png = await agentBrowser.screenshotPng(ctx.sessionId, mode(ctx.sessionId));
      const path = `screenshots/${randomUUID()}.png`;
      const fs = ctx.box.fs(ctx.cwd);
      await fs.createDir("screenshots", { recursive: true });
      await fs.writeFile(path, png);
      const html = `<img src="data:image/png;base64,${Buffer.from(png).toString("base64")}" style="max-width:100%;height:auto;display:block;margin:0 auto" />`;
      return { text: `Saved ${path}`, details: { artifact: { artifact: "html", content: html, title: "Screenshot" } } };
    },
  }),
  ((): ToolSpec<typeof takeoverSchema> => ({
    name: "browser_request_takeover",
    description:
      "Hand the browser to the user for a CAPTCHA, login wall, 2FA, payment step, or anything only a person can do or decide. " +
      "Use it early, not as a last resort. Their answer arrives as your next message; read the page again afterwards.",
    schema: takeoverSchema,
    gate: (a) => ({ kind: "human", summary: `The agent needs you in the browser: ${a.reason}`, args: a }),
    run: async () => ({ text: "The user finished. Read the page again to see what changed." }),
  }))() as ToolSpec,
];

