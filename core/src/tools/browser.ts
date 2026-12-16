// A headless browser the user can watch and take over: one session per task. Opening, reading, scrolling, hovering, waiting, tabs and screenshots run; clicks, typing, choices, keys, dialogs, scripts and files go through the gate; a hand-over waits for the user.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { z } from "zod";
import { BoxError } from "../ports/box.ts";
import type { AgentStep, BrowserPage } from "../ports/browser.ts";
import { defineTool, type ToolContext, type ToolResult } from "./spec.ts";

const ACTIONS = [
  "open",
  "read",
  "click",
  "fill",
  "select",
  "check",
  "uncheck",
  "press",
  "hover",
  "scroll",
  "wait",
  "dialog",
  "tab",
  "back",
  "screenshot",
  "eval",
  "upload",
  "download",
  "handover",
] as const;
const CHANGES = new Set(["click", "fill", "select", "check", "uncheck", "press", "dialog", "eval", "upload", "download"]);
// Acting on a reference the user may have moved since the last read could land on something else.
const BY_REFERENCE = new Set(["click", "fill", "select", "check", "uncheck", "hover", "upload", "download"]);
// Steps after which the page may show something new, so the result is the page read again; typing and choices skip it so a form stays cheap.
const READS_AFTER = new Set(["open", "click", "press", "hover", "scroll", "wait", "dialog", "tab", "back"]);
const tooBig = (ctx: ToolContext) => new Error(`Files over ${ctx.fileBytes / 1024 ** 2} MB are not moved (Settings, Limits).`);

const at = (p: BrowserPage) => `${p.title ? `${p.title} · ` : ""}${p.url}`;

const Schema = z.object({
  action: z.enum(ACTIONS),
  url: z.string().optional().describe("open: the http or https address"),
  target: z.string().optional().describe("An @eN reference; tab: a tab such as t2, or none to list them"),
  label: z.string().max(120).optional().describe("The target as the page names it"),
  text: z.string().optional().describe("fill: text to type; select: the option; wait: text to wait for; dialog: a prompt's answer"),
  key: z.string().optional().describe("press: a key such as Enter or Escape"),
  direction: z.enum(["up", "down"]).optional().describe("scroll"),
  accept: z.boolean().optional().describe("dialog: false to dismiss"),
  script: z.string().optional().describe("eval: JavaScript; its value returns as JSON"),
  path: z.string().optional().describe("upload: a file in the task's folder"),
  reason: z.string().max(200).optional().describe("handover: what the user should do"),
});

export const browser = defineTool({
  name: "browser",
  description:
    "A headless browser the user can watch, for pages web_fetch cannot read or that need clicks or forms. " +
    "open loads a URL and returns the page's elements with @eN references; read returns them again. " +
    "click, fill, select, check, uncheck, hover, upload and download act on a reference; press sends a key; scroll moves the page; wait waits for text; dialog answers an alert; tab lists or switches tabs; back goes back. " +
    "Clicks, keys and moves return the page; screenshot shows it as an image, in the next step only. " +
    "Use this, not a browser scripted in the box. handover asks the user to do what only a person should (a captcha, a sign-in).",
  schema: Schema,
  gate(a) {
    if (a.action === "handover") return { kind: "user", summary: `browser: ${a.reason ?? "take over"}` };
    if (!CHANGES.has(a.action)) return null;
    const el = a.label ? `"${a.label}"` : (a.target ?? "");
    const what =
      a.action === "press"
        ? `press ${a.key ?? ""}`
        : a.action === "eval"
          ? `eval ${a.script ?? ""}`
          : a.action === "upload"
            ? `upload ${a.path ?? ""} to ${el}`
            : a.action === "select"
              ? `select "${a.text ?? ""}" in ${el}`
              : a.action === "dialog"
                ? `${a.accept === false ? "dismiss" : "accept"} the dialog${a.text ? ` with "${a.text}"` : ""}`
                : `${a.action} ${el}`;
    const args = Object.fromEntries(Object.entries(a).filter(([k, v]) => v !== undefined && k !== "url" && k !== "reason"));
    return { kind: "browser", action: a.action, summary: `browser: ${what.trim()}`, args };
  },
  async run(a, ctx) {
    const s = ctx.task.id;
    const live = ctx.services.browser;
    if (a.action === "handover") return handedBack(ctx);
    await live.whenFree(s, ctx.signal, () => ctx.onOutput("Waiting while the user has the browser.\n"));
    if (BY_REFERENCE.has(a.action) && live.stale(s)) throw new Error("The user used the browser since the page was last read, so its references may point elsewhere. Read the page, then act.");
    const r = await step(a, ctx);
    live.refresh(s);
    if (a.action === "read" || !READS_AFTER.has(a.action) || !r.ok || ctx.browser.lastPage(s)?.dialog) return r;
    // The page as it is now, so a model never acts on a reference it has not seen.
    const { page, text } = await ctx.browser.snapshot(s, ctx.signal);
    live.fresh(s);
    return { ...r, output: `${r.output}\n\n${at(page)}\n\n${text || "(nothing on the page)"}` };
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

/** What a step did, a tab it brought to the front and a dialog it opened. */
const done = (what: string, p: BrowserPage): ToolResult => ({
  ok: true,
  output: `${what}${p.newTab ? ` It opened a new tab, ${p.newTab}, which is now in front.` : ""}${p.dialog ? ` A ${p.dialog} is open and blocks the page; answer it with dialog.` : ""}`,
});

async function step(a: z.infer<typeof Schema>, ctx: ToolContext): Promise<ToolResult> {
  const s = ctx.task.id;
  const need = (v: string | undefined, name: string) => {
    if (!v) throw new Error(`${a.action} needs ${name}.`);
    if (v.startsWith("-")) throw new Error(`${name} may not start with "-".`);
    return v;
  };
  const agent = (st: AgentStep) => ctx.browser.step(s, st, ctx.signal);
  switch (a.action) {
    case "open":
      return done("Opened.", await ctx.browser.open(s, need(a.url, "url"), ctx.signal));
    case "read": {
      const { page, text } = await ctx.browser.snapshot(s, ctx.signal);
      ctx.services.browser.fresh(s);
      return { ok: true, output: `${at(page)}\n\n${text || "(nothing on the page)"}` };
    }
    case "click":
      return done("Clicked.", await ctx.browser.click(s, need(a.target, "target"), ctx.signal));
    case "fill":
      return done("Filled.", await ctx.browser.fill(s, need(a.target, "target"), a.text ?? "", ctx.signal));
    case "select":
      return done(`Selected "${a.text}".`, await agent({ kind: "select", target: need(a.target, "target"), option: need(a.text, "text") }));
    case "check":
    case "uncheck":
      return done(a.action === "check" ? "Checked." : "Unchecked.", await agent({ kind: "check", target: need(a.target, "target"), on: a.action === "check" }));
    case "press":
      return done("Pressed.", await ctx.browser.press(s, need(a.key, "key"), ctx.signal));
    case "hover":
      return done("Hovered.", await agent({ kind: "hover", target: need(a.target, "target") }));
    case "scroll":
      return done(`Scrolled ${a.direction ?? "down"}.`, await agent({ kind: "scroll", direction: a.direction ?? "down" }));
    case "wait":
      return done(`"${a.text}" is on the page.`, await agent({ kind: "wait", text: need(a.text, "text") }));
    case "dialog":
      return done(a.accept === false ? "Dismissed." : "Accepted.", await agent({ kind: "dialog", accept: a.accept !== false, ...(a.text ? { text: need(a.text, "text") } : {}) }));
    case "tab": {
      if (a.target) return done(`Switched to ${a.target}.`, await agent({ kind: "tab", id: need(a.target, "target") }));
      const tabs = await ctx.browser.tabs(s, ctx.signal);
      return { ok: true, output: tabs.map((t) => `${t.id}${t.active ? " (in front)" : ""} · ${at(t)}`).join("\n") || "No tabs are open." };
    }
    case "back":
      return done("Went back.", await ctx.browser.back(s, ctx.signal));
    case "screenshot": {
      const path = `.cortex/browser/${ctx.executionId}.png`;
      await inTemp(async (dir) => {
        const local = join(dir, "shot.png");
        await ctx.browser.screenshot(s, local, ctx.signal);
        await ctx.box.put(posix.join(ctx.cwd, path), Bun.file(local).stream(), { overwrite: true });
      });
      const page = ctx.browser.lastPage(s);
      return { ok: true, output: `The page as it shows now${page ? `: ${at(page)}` : ""}.`, image: path };
    }
    case "eval": {
      const out = await ctx.browser.eval(s, a.script ?? "", ctx.signal);
      return { ok: true, output: out.length > ctx.resultChars ? `${out.slice(0, ctx.resultChars)}\n[Cut at ${ctx.resultChars} of ${out.length} characters.]` : out };
    }
    case "upload": {
      const target = need(a.target, "target");
      const file = await ctx.box.fs({ op: "stat", cwd: ctx.cwd, path: need(a.path, "path") }, ctx.signal);
      if (file.size > ctx.fileBytes) throw tooBig(ctx);
      return inTemp(async (dir) => {
        // The page sees the file's own name.
        const local = join(dir, posix.basename(file.path));
        await Bun.write(local, await ctx.box.raw(file.path));
        return done(`Uploaded ${a.path}.`, await ctx.browser.upload(s, target, local, ctx.signal));
      });
    }
    case "download": {
      const target = need(a.target, "target");
      return inTemp(async (dir) => {
        const local = join(dir, "download");
        const { name } = await ctx.browser.download(s, target, local, ctx.signal);
        const f = Bun.file(local);
        if (f.size > ctx.fileBytes) throw tooBig(ctx);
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
