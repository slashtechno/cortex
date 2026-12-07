// A headless browser the user can watch and take over: one session per task. Opening and reading run; clicks, typing and keys go through the gate; a hand-over waits for the user.
import { z } from "zod";
import type { BrowserPage } from "../ports/browser.ts";
import { defineTool, type ToolContext, type ToolResult } from "./spec.ts";

const ACTIONS = ["open", "read", "click", "fill", "press", "back", "handover"] as const;
const CHANGES = new Set(["click", "fill", "press"]);

const at = (p: BrowserPage) => `${p.title ? `${p.title} · ` : ""}${p.url}`;

const Schema = z.object({
  action: z.enum(ACTIONS),
  url: z.string().optional().describe("open: the http or https address"),
  target: z.string().optional().describe("click and fill: an @eN reference from read"),
  label: z.string().max(120).optional().describe("click and fill: what the element is, as the page shows it, such as 'Place order button'"),
  text: z.string().optional().describe("fill: the text to type into the field"),
  key: z.string().optional().describe("press: a key such as Enter, Tab or Escape"),
  reason: z.string().max(200).optional().describe("handover: what the user should do, such as 'Solve the captcha' or 'Sign in to your bank'"),
});

export const browser = defineTool({
  name: "browser",
  description:
    "Use a headless browser the user can watch, for pages web_fetch cannot read or that need a click or a form. " +
    "open loads a URL; read returns the page's elements with @eN references; click, fill and press act on a reference; back goes to the previous page. " +
    "handover asks the user to take over for what only a person should do, such as a captcha, a sign-in or a one-time code, and returns the page once they are done. " +
    "Read again after acting to see the result.",
  schema: Schema,
  gate(a) {
    if (a.action === "handover") return { kind: "user", summary: `browser: ${a.reason ?? "take over"}` };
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
    const s = ctx.task.id;
    const live = ctx.services.browser;
    if (a.action === "handover") return handedBack(ctx);
    await live.whenFree(s, ctx.signal, () => ctx.onOutput("Waiting while the user has the browser.\n"));
    // The user may have moved the page since the last read, so an approved click could land on something else.
    if (CHANGES.has(a.action) && live.stale(s)) throw new Error("The user used the browser since the page was last read, so its references may point elsewhere. Read the page, then act.");
    const r = await step(a, ctx);
    if (a.action === "open" || a.action === "read") live.fresh(s);
    live.refresh(s);
    return r;
  },
});

/** After a hand-over: the page as it is now, or where it was if the browser closed while waiting. */
async function handedBack(ctx: ToolContext): Promise<ToolResult> {
  const s = ctx.task.id;
  await ctx.services.browser.handBack(s);
  if (!(await ctx.browser.live(s))) {
    const last = ctx.browser.lastPage(s);
    return { ok: false, output: `The browser closed while waiting for the user${last ? `; it was at ${at(last)}` : ""}. Open the page again and hand over once more if needed.` };
  }
  const { page, text } = await ctx.browser.snapshot(s, ctx.signal);
  ctx.services.browser.fresh(s);
  return { ok: true, output: `The user is done and handed the browser back.\n\n${at(page)}\n\n${text || "(nothing on the page)"}` };
}

async function step(a: z.infer<typeof Schema>, ctx: ToolContext): Promise<ToolResult> {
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
  throw new Error(`Unknown action ${String(a.action)}.`);
}
