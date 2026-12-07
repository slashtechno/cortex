// A headless browser for pages that need a click or a form: one session per task, no logins. Opening and reading run; clicks, typing and keys go through the gate.
import { z } from "zod";
import type { BrowserPage } from "../ports/browser.ts";
import { defineTool, type ToolContext, type ToolResult } from "./spec.ts";

const ACTIONS = ["open", "read", "click", "fill", "press", "back"] as const;
const CHANGES = new Set(["click", "fill", "press"]);

const at = (p: BrowserPage) => `${p.title ? `${p.title} · ` : ""}${p.url}`;

const Schema = z.object({
  action: z.enum(ACTIONS),
  url: z.string().optional().describe("open: the http or https address"),
  target: z.string().optional().describe("click and fill: an @eN reference from read"),
  label: z.string().max(120).optional().describe("click and fill: what the element is, as the page shows it, such as 'Place order button'"),
  text: z.string().optional().describe("fill: the text to type into the field"),
  key: z.string().optional().describe("press: a key such as Enter, Tab or Escape"),
});

export const browser = defineTool({
  name: "browser",
  description:
    "Use a headless browser with no logins, for pages web_fetch cannot read or that need a click or a form. " +
    "open loads a URL; read returns the page's elements with @eN references; click, fill and press act on a reference; back goes to the previous page. " +
    "Read again after acting to see the result.",
  schema: Schema,
  gate(a) {
    if (!CHANGES.has(a.action)) return null;
    const what = a.action === "press" ? `press ${a.key ?? ""}` : `${a.action} ${a.label ? `"${a.label}"` : (a.target ?? "")}`;
    const args = {
      action: a.action,
      ...(a.target ? { target: a.target } : {}),
      ...(a.label ? { label: a.label } : {}),
      ...(a.text !== undefined ? { text: a.text } : {}),
      ...(a.key ? { key: a.key } : {}),
    };
    return { kind: "browser", action: a.action, summary: `browser: ${what.trim()}`, args };
  },
  async run(a, ctx) {
    const r = await step(a, ctx);
    if (a.action === "read") return r;
    return { ...r, ...(await shoot(ctx)) };
  },
});

/** A screenshot after a step that moves or changes the page, saved in the task's folder for the user; a failed one is left out. */
async function shoot(ctx: ToolContext): Promise<{ shot?: string }> {
  try {
    const png = await ctx.browser.screenshot(ctx.task.id, ctx.signal);
    const r = await ctx.box.put(`${ctx.cwd}/.cortex/browser/${ctx.callId}.png`, new Blob([new Uint8Array(png)]).stream(), { overwrite: true });
    return { shot: r.path };
  } catch {
    return {};
  }
}

async function step(a: z.infer<typeof Schema>, ctx: ToolContext): Promise<ToolResult> {
  {
    const s = ctx.task.id;
    const need = (v: string | undefined, name: string) => {
      if (!v) throw new Error(`${a.action} needs ${name}.`);
      if (v.startsWith("-")) throw new Error(`${name} may not start with "-".`);
      return v;
    };
    switch (a.action) {
      case "open": {
        const p = await ctx.browser.open(s, need(a.url, "url"), ctx.signal);
        return { ok: true, output: `Opened ${at(p)}. Read the page to see it.` };
      }
      case "read": {
        const { page, text } = await ctx.browser.snapshot(s, ctx.signal);
        return { ok: true, output: `${at(page)}\n\n${text || "(nothing on the page)"}` };
      }
      case "click":
        return { ok: true, output: `Clicked. Now at ${at(await ctx.browser.click(s, need(a.target, "target"), ctx.signal))}.` };
      case "fill":
        return { ok: true, output: `Filled. Now at ${at(await ctx.browser.fill(s, need(a.target, "target"), a.text ?? "", ctx.signal))}.` };
      case "press":
        return { ok: true, output: `Pressed. Now at ${at(await ctx.browser.press(s, need(a.key, "key"), ctx.signal))}.` };
      case "back":
        return { ok: true, output: `Now at ${at(await ctx.browser.back(s, ctx.signal))}.` };
    }
  }
  throw new Error(`Unknown action ${String(a.action)}.`);
}
