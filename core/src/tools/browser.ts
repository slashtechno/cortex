// A headless browser the user can watch and take over: one session per task. Opening and reading run; clicks, typing, keys, scripts and files go through the gate; a hand-over waits for the user.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { z } from "zod";
import { MAX_UPLOAD_BYTES } from "@cortex/shared";
import { BoxError } from "../ports/box.ts";
import type { BrowserPage } from "../ports/browser.ts";
import { defineTool, type ToolContext, type ToolResult } from "./spec.ts";

const ACTIONS = ["open", "read", "click", "fill", "press", "back", "eval", "upload", "download", "handover"] as const;
const CHANGES = new Set(["click", "fill", "press", "eval", "upload", "download"]);
// Acting on a reference the user may have moved since the last read could land on something else.
const BY_REFERENCE = new Set(["click", "fill", "press", "upload", "download"]);
const TOO_BIG = `Files over ${MAX_UPLOAD_BYTES / 1024 ** 3} GB are not moved.`;

const at = (p: BrowserPage) => `${p.title ? `${p.title} · ` : ""}${p.url}`;

const Schema = z.object({
  action: z.enum(ACTIONS),
  url: z.string().optional().describe("open: the http or https address"),
  target: z.string().optional().describe("click, fill, upload and download: an @eN reference from read"),
  label: z.string().max(120).optional().describe("click, fill, upload and download: what the element is, as the page shows it, such as 'Place order button'"),
  text: z.string().optional().describe("fill: the text to type into the field"),
  key: z.string().optional().describe("press: a key such as Enter, Tab or Escape"),
  script: z.string().optional().describe("eval: JavaScript run in the page; its value is returned as JSON"),
  path: z.string().optional().describe("upload: a file in the task's folder for the file input"),
  reason: z.string().max(200).optional().describe("handover: what the user should do, such as 'Solve the captcha' or 'Sign in to your bank'"),
});

export const browser = defineTool({
  name: "browser",
  description:
    "Use a headless browser the user can watch, for pages web_fetch cannot read or that need a click or a form. " +
    "open loads a URL; read returns the page's elements with @eN references; click, fill and press act on a reference; back goes to the previous page. " +
    "eval runs JavaScript in the page; upload sets a file input to a file from the task's folder; download clicks a link and saves the file to the task's folder. " +
    "Use this tool rather than scripting a browser in the box (Playwright, Puppeteer, Selenium). " +
    "handover asks the user to take over for what only a person should do, such as a captcha, a sign-in or a one-time code, and returns the page once they are done. " +
    "Read again after acting to see the result.",
  schema: Schema,
  gate(a) {
    if (a.action === "handover") return { kind: "user", summary: `browser: ${a.reason ?? "take over"}` };
    if (!CHANGES.has(a.action)) return null;
    const el = a.label ? `"${a.label}"` : (a.target ?? "");
    const what = a.action === "press" ? `press ${a.key ?? ""}` : a.action === "eval" ? `eval ${a.script ?? ""}` : a.action === "upload" ? `upload ${a.path ?? ""} to ${el}` : `${a.action} ${el}`;
    const args = {
      action: a.action,
      ...(a.target ? { target: a.target } : {}),
      ...(a.label ? { label: a.label } : {}),
      ...(a.text !== undefined ? { text: a.text } : {}),
      ...(a.key ? { key: a.key } : {}),
      ...(a.script !== undefined ? { script: a.script } : {}),
      ...(a.path ? { path: a.path } : {}),
    };
    return { kind: "browser", action: a.action, summary: `browser: ${what.trim()}`, args };
  },
  async run(a, ctx) {
    const s = ctx.task.id;
    const live = ctx.services.browser;
    if (a.action === "handover") return handedBack(ctx);
    await live.whenFree(s, ctx.signal, () => ctx.onOutput("Waiting while the user has the browser.\n"));
    if (BY_REFERENCE.has(a.action) && live.stale(s)) throw new Error("The user used the browser since the page was last read, so its references may point elsewhere. Read the page, then act.");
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
    case "eval": {
      const out = await ctx.browser.eval(s, a.script ?? "", ctx.signal);
      return { ok: true, output: out.length > ctx.resultChars ? `${out.slice(0, ctx.resultChars)}\n[Cut at ${ctx.resultChars} of ${out.length} characters.]` : out };
    }
    case "upload": {
      const target = need(a.target, "target");
      const file = await ctx.box.fs({ op: "stat", cwd: ctx.cwd, path: need(a.path, "path") }, ctx.signal);
      if (file.size > MAX_UPLOAD_BYTES) throw new Error(TOO_BIG);
      return inTemp(async (dir) => {
        // The page sees the file's own name.
        const local = join(dir, posix.basename(file.path));
        await Bun.write(local, await ctx.box.raw(file.path));
        return { ok: true, output: `Uploaded ${a.path}. Now at ${at(await ctx.browser.upload(s, target, local, ctx.signal))}.` };
      });
    }
    case "download": {
      const target = need(a.target, "target");
      return inTemp(async (dir) => {
        const local = join(dir, "download");
        const { name } = await ctx.browser.download(s, target, local, ctx.signal);
        const f = Bun.file(local);
        if (f.size > MAX_UPLOAD_BYTES) throw new Error(TOO_BIG);
        const saved = await saveFree(ctx, fileName(name), f);
        return { ok: true, output: `Downloaded to ${posix.relative(ctx.cwd, saved.path)} (${saved.size} bytes).`, filesChanged: [saved.path] };
      });
    }
  }
  throw new Error(`Unknown action ${String(a.action)}.`);
}

/** Runs `f` with a fresh folder on core's disk, removed after. */
async function inTemp<T>(f: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "cortex-browser-"));
  try {
    return await f(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** The server's name as one plain file name, or "download". */
const fileName = (name: string | null) =>
  posix
    .basename((name ?? "").replaceAll("\\", "/"))
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/^\.+/, "")
    .trim() || "download";

/** Saves into the task's folder under the first free name: "report.pdf", then "report (2).pdf" and on. */
async function saveFree(ctx: ToolContext, name: string, file: Blob) {
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let n = 1; ; n++) {
    try {
      return await ctx.box.put(posix.join(ctx.cwd, n === 1 ? name : `${stem} (${n})${ext}`), file.stream(), { overwrite: false });
    } catch (e) {
      if (!(e instanceof BoxError && e.code === "exists")) throw e;
    }
  }
}
