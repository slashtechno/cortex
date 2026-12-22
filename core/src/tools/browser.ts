// The browser tools, one session per task: Cortex's headless one, which the user can watch and take over, and the user's own, a site at a time. Opening, reading, scrolling, hovering, waiting, tabs and screenshots run; clicks, typing, choices, keys, dialogs, scripts and files go through the gate; a hand-over waits for the user.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { z } from "zod";
import { BoxError, numbered } from "../ports/box.ts";
import type { AgentStep, Browser, BrowserPage } from "../ports/browser.ts";
import type { Task } from "../store/index.ts";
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
  text: z.string().optional().describe("fill: text to type; select: the option; wait: text to wait for; dialog: a prompt's answer"),
  key: z.string().optional().describe("press: a key such as Enter or Escape"),
  direction: z.enum(["up", "down"]).optional().describe("scroll"),
  accept: z.boolean().optional().describe("dialog: false to dismiss"),
  script: z.string().optional().describe("eval: JavaScript; its value returns as JSON"),
  path: z.string().optional().describe("upload: a file in the task's folder"),
  reason: z.string().max(200).optional().describe("handover: what the user should do"),
});

/** Keys that move about a page; any other may submit or change something. */
const MOVES = /^(Tab|Shift\+Tab|Escape|Arrow(Up|Down|Left|Right)|PageUp|PageDown|Home|End)$/;
/** Steps that fill in a form without sending it. */
const TYPES = new Set(["fill", "select", "check", "uncheck"]);

/** A browser other than Cortex's own: which sites the user allows there, and who has it. */
export type OtherBrowser = {
  browser: Browser;
  live: ToolContext["services"]["browser"];
  /** `refusal`: why the address can never be opened there. */
  site(task: Pick<Task, "id" | "parentId">, url: string): { site: string; allowed: boolean; name: string } | { refusal: string };
  /** The browser's name, for the card and the log. */
  name(task: string): string | undefined;
  /** The sites the user allows there now. */
  sites(task: string): string[];
  /** The tabs the user added that no task has taken, and taking one, which brings it to the front. */
  added(task: string, signal: AbortSignal): Promise<{ tab: number; url: string; title: string }[]>;
  take(task: string, tab: number, signal: AbortSignal): Promise<BrowserPage>;
  /** A step starts, which may first wait for the browser; and ends. */
  started(task: Pick<Task, "id" | "parentId">): void;
  ended(task: Pick<Task, "id" | "parentId">): void;
};

type Args = z.infer<typeof Schema>;

/** What the step does and to what. The element is named as the page names it, never as the model does, since the user and the reviewer decide by it. */
function describe(a: Args, el: string): string {
  switch (a.action) {
    case "press":
      return `press ${a.key ?? ""}`;
    case "eval":
      return `eval ${a.script ?? ""}`;
    case "upload":
      return `upload ${a.path ?? ""} to ${el}`;
    case "select":
      return `select "${a.text ?? ""}" in ${el}`;
    case "dialog":
      return `${a.accept === false ? "dismiss" : "accept"} the dialog${a.text ? ` with "${a.text}"` : ""}`;
    default:
      return `${a.action} ${el}`;
  }
}

function browserTool(o: { name: string; description: string; actions: readonly Args["action"][]; other?: OtherBrowser }) {
  const { other } = o;
  const portOf = (ctx: { browser: Browser }) => other?.browser ?? ctx.browser;
  return defineTool({
    name: o.name,
    description: o.description,
    schema: Schema.extend({ action: z.enum(o.actions as [Args["action"], ...Args["action"][]]) }),
    check(a, ctx) {
      if (!other || a.action === "handover") return null;
      // Listing needs no page, and the browser itself keeps a tab to the allowed sites.
      if (a.action === "tab") return null;
      const url = a.action === "open" ? (a.url ?? "") : other.browser.lastPage(ctx.task.id)?.url;
      if (!url) return "No page is open in the user's browser. Open one first.";
      const s = other.site(ctx.task, url);
      if ("refusal" in s) return s.refusal;
      return s.allowed || a.action === "open" ? null : `${s.site} is no longer allowed. Open the page again to ask the user.`;
    },
    gate(a, at) {
      if (a.action === "handover") return { kind: "user", summary: `${o.name}: ${a.reason ?? "take over"}` };
      const browser = portOf(at);
      if (a.action === "open" && a.url) {
        const s = other?.site(at.task, a.url);
        if (s && "site" in s)
          return s.allowed ? { kind: "look", target: { browser: s.name } } : { kind: "site", summary: `${o.name}: use ${s.site} in ${s.name}`, target: { browser: s.name, site: s.site, grant: true } };
        return null;
      }
      const name = other?.name(at.task.id);
      const where = name ? { browser: name } : {};
      if (!CHANGES.has(a.action)) return name ? { kind: "look", target: where } : null;
      const el = a.target ? browser.element(at.task.id, a.target) : null;
      const element = el ? `${el.role} "${el.name}"` : undefined;
      const page = browser.lastPage(at.task.id)?.url;
      const site = page && URL.canParse(page) ? new URL(page).hostname : undefined;
      const { url: _url, reason: _reason, ...rest } = a;
      const args = Object.fromEntries(Object.entries({ ...rest, element, site }).filter(([, v]) => v !== undefined));
      return {
        kind: "browser",
        action: a.action,
        summary: `${o.name}: ${describe(a, element ?? a.target ?? "").trim()}${site ? ` on ${site}` : ""}`,
        args,
        ...(other && (TYPES.has(a.action) || (a.action === "click" && el?.role === "link") || (a.action === "press" && MOVES.test(a.key ?? ""))) ? { light: true } : {}),
        ...(site || element || name ? { target: { ...where, ...(site ? { site } : {}), ...(element ? { element } : {}) } } : {}),
      };
    },
    async run(a, given) {
      const ctx = other ? { ...given, browser: other.browser, services: { ...given.services, browser: other.live } } : given;
      const s = ctx.task.id;
      const live = ctx.services.browser;
      if (a.action === "handover") return handedBack(ctx);
      other?.started(ctx.task);
      try {
        await live.whenFree(s, ctx.signal, () =>
          ctx.onOutput(other ? "Waiting for your browser. Open Cortex in a tab there, and check that it is on in the extension.\n" : "Waiting while the user has the browser.\n"),
        );
        if (BY_REFERENCE.has(a.action) && live.stale(s)) throw new Error("The user used the browser since the page was last read, so its references may point elsewhere. Read the page, then act.");
        const stepped = other && a.action === "tab" ? await userTab(a.target, other, ctx) : await step(a, ctx);
        // Said where the task arrives at a page, so the agent never takes it for its own browser.
        const r = other && (a.action === "open" || a.action === "tab") ? { ...stepped, output: `${stepped.output} This is the user's own browser, ${other.name(s)}.` } : stepped;
        const page = ctx.browser.lastPage(s);
        live.refresh(s);
        if (a.action === "read" || !READS_AFTER.has(a.action) || !r.ok || page?.dialog || (a.action === "tab" && !a.target)) return r;
        // The page as it is now, so a model never acts on a reference it has not seen.
        const now = await ctx.browser.snapshot(s, ctx.signal);
        live.fresh(s);
        return { ...r, output: `${r.output}\n\n${at(now.page)}\n\n${now.text || "(nothing on the page)"}` };
      } finally {
        other?.ended(ctx.task);
      }
    },
  });
}

export const browser = browserTool({
  name: "browser",
  description:
    "A headless browser the user can watch, for pages web_fetch cannot read or that need clicks or forms. " +
    "open loads a URL and returns the page's elements with @eN references; read returns them again. " +
    "click, fill, select, check, uncheck, hover, upload and download act on a reference; press sends a key; scroll moves the page; wait waits for text; dialog answers an alert; tab lists or switches tabs; back goes back. " +
    "Clicks, keys and moves return the page; screenshot shows it as an image, in the next step only. " +
    "Use this, not a browser scripted in the box. handover asks the user to do what only a person should (a captcha, a sign-in).",
  actions: ACTIONS,
});

/** Left out in the user's browser: a script could read anything the page can, and files would come from and go to their computer. */
const NOT_THERE = new Set<Args["action"]>(["eval", "upload", "download"]);

/** The same steps in the user's own browser, in place of `browser` in a task the user set to it. */
export const userBrowser = (other: OtherBrowser) =>
  browserTool({
    name: "user_browser",
    description:
      "The user's own browser, with their sign-ins: what is done here is done as them. " +
      "Use it for anything behind a sign-in, and assume they are signed in unless the page shows otherwise. Use web_fetch for pages that need no sign-in or clicks. " +
      "open a URL, then act on its @eN references; the other actions work on the open page. Only https addresses open, and a site the user has not allowed asks them first. tab lists the open tabs, those the user added (a1, a2) and the allowed sites; with a target it goes to that tab. " +
      "handover asks the user to do a step themselves (a password, a code, a payment).",
    actions: ACTIONS.filter((a) => !NOT_THERE.has(a)),
    other,
  });

/** The tabs of the task and those the user added, or a switch to one of them. */
async function userTab(target: string | undefined, other: OtherBrowser, ctx: ToolContext): Promise<ToolResult> {
  const s = ctx.task.id;
  const added = await other.added(s, ctx.signal);
  if (target) {
    const t = /^a\d+$/.test(target) ? added[Number(target.slice(1)) - 1] : undefined;
    if (/^a\d+$/.test(target) && !t) throw new Error(`There is no ${target}. List the tabs again.`);
    return t ? done(`Took ${target}, a tab the user added.`, await other.take(s, t.tab, ctx.signal)) : step({ action: "tab", target }, ctx);
  }
  // Asking a session with no page would open an empty tab.
  const own = ctx.browser.lastPage(s) ? await ctx.browser.tabs(s, ctx.signal) : [];
  const sites = other.sites(s);
  const lines = [...own.map((t) => `${t.id}${t.active ? " (in front)" : ""} · ${at(t)}`), ...added.map((t, i) => `a${i + 1} (added by the user) · ${at(t)}`)];
  return { ok: true, output: `${lines.join("\n") || "No tabs are open."}\n\nAllowed sites: ${sites.join(", ") || "none yet"}.` };
}

/** After a hand-over: the page as it is now, or where it was if the browser closed while waiting. */
async function handedBack(ctx: ToolContext): Promise<ToolResult> {
  const s = ctx.task.id;
  await ctx.services.browser.handBack(s);
  if (!(await ctx.browser.isOpen(s))) {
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
  output: `${what}${p.newTab ? ` It opened a new tab, ${p.newTab}, which is now in front.` : ""}${p.dialog ? ` A ${p.dialog} is open and blocks the page; answer it with dialog.` : ""}${p.held ? ` The page tried to go to ${p.held}, a site that is not allowed. To go there, open that address, which asks the user.` : ""}`,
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
  for (let n = 1; ; n++) {
    try {
      return await ctx.box.put(numbered(posix.join(ctx.cwd, name), n), file.stream(), { overwrite: false });
    } catch (e) {
      if (!(e instanceof BoxError && e.code === "exists")) throw e;
    }
  }
}
