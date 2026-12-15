// The browser tool against a fake browser: opening and reading run, clicks, typing, keys, scripts and files ask in Strict and go to the reviewer in Auto.
import { expect, test } from "bun:test";
import { RECOMMENDED_LIMITS, type Rule } from "@cortex/shared";
import { check, type GateContext } from "../src/gate/index.ts";
import { fakeReviewer } from "../src/adapters/fake/web.ts";
import { fakeBrowser } from "../src/adapters/fake/browser.ts";
import { fakeBox } from "../src/adapters/fake/box.ts";
import { compactSnapshot } from "../src/adapters/browser/index.ts";
import { builtinTools } from "../src/tools/index.ts";
import { pendingAction, rig, settled, waiting } from "./helpers.ts";

const tool = builtinTools().get("browser")!;
const gateOf = (args: object) => tool.gate(tool.schema.parse(args));
const PAGE = "https://example.com/";
const SNAPSHOT = '- main\n  - textbox "Name" [ref=e1]\n  - button "Send" [ref=e2]';

test("looking needs no decision; clicks, typing, choices, keys and dialogs are browser steps for the gate, named as the page shows them", () => {
  const looks = [
    { action: "open", url: PAGE },
    { action: "read" },
    { action: "back" },
    { action: "scroll" },
    { action: "hover", target: "@e1" },
    { action: "wait", text: "Done" },
    { action: "tab" },
    { action: "screenshot" },
  ];
  for (const a of looks) expect(gateOf(a)).toBeNull();
  expect(gateOf({ action: "select", target: "@e5", label: "Country", text: "Canada" })).toMatchObject({ kind: "browser", summary: 'browser: select "Canada" in "Country"' });
  expect(gateOf({ action: "check", target: "@e6", label: "I agree" })).toMatchObject({ kind: "browser", summary: 'browser: check "I agree"' });
  expect(gateOf({ action: "dialog", accept: false })).toMatchObject({ kind: "browser", summary: "browser: dismiss the dialog" });
  expect(gateOf({ action: "click", target: "@e2", label: "Send button" })).toEqual({
    kind: "browser",
    action: "click",
    summary: 'browser: click "Send button"',
    args: { action: "click", target: "@e2", label: "Send button" },
  });
  expect(gateOf({ action: "fill", target: "@e1", text: "Ann" })).toMatchObject({ kind: "browser", summary: "browser: fill @e1", args: { text: "Ann" } });
  expect(gateOf({ action: "press", key: "Enter" })).toMatchObject({ kind: "browser", summary: "browser: press Enter" });
  expect(gateOf({ action: "eval", script: "document.title" })).toMatchObject({ kind: "browser", summary: "browser: eval document.title", args: { script: "document.title" } });
  expect(gateOf({ action: "upload", target: "@e3", label: "Resume", path: "cv.pdf" })).toMatchObject({ kind: "browser", summary: 'browser: upload cv.pdf to "Resume"', args: { path: "cv.pdf" } });
  expect(gateOf({ action: "download", target: "@e4", label: "Invoice" })).toMatchObject({ kind: "browser", action: "download", summary: 'browser: download "Invoice"' });
});

test("upload sends a file from the task's folder; download saves into it under the server's name, never over a file; eval's JSON is cut to the result size", async () => {
  const browser = fakeBrowser({ [PAGE]: "invoice text" });
  const box = fakeBox();
  const live = { whenFree: async () => {}, stale: () => false, fresh: () => {}, handBack: async () => {}, refresh: () => {} };
  const ctx = { task: { id: "t1" }, box, cwd: "p/t1", browser, resultChars: 8, signal: AbortSignal.timeout(5000), onOutput: () => {}, services: { browser: live } } as never;
  const run = (args: object) => tool.run(tool.schema.parse(args), ctx);
  await box.fs({ op: "write", cwd: "p/t1", path: "cv.txt", content: "my cv" });
  await browser.open("t1", PAGE, AbortSignal.timeout(1000));
  await run({ action: "upload", target: "@e3", path: "cv.txt" });
  expect(browser.calls.at(-1)).toBe("t1 upload @e3 my cv");
  expect(await run({ action: "download", target: "@e4" })).toMatchObject({ output: "Downloaded to e4.txt (12 bytes).", filesChanged: ["p/t1/e4.txt"] });
  expect(await run({ action: "download", target: "@e4" })).toMatchObject({ filesChanged: ["p/t1/e4 (2).txt"] });
  expect(await (await box.raw("p/t1/e4 (2).txt")).text()).toBe("invoice text");
  expect((await run({ action: "eval", script: "document.body.innerText" })).output).toStartWith('"invoice');
});

test("a screenshot is saved in the task's folder and shown to the model; a choice goes to the page as a step", async () => {
  const browser = fakeBrowser({ [PAGE]: SNAPSHOT });
  const box = fakeBox();
  const live = { whenFree: async () => {}, stale: () => false, fresh: () => {}, handBack: async () => {}, refresh: () => {} };
  const ctx = { task: { id: "t1" }, box, cwd: "p/t1", executionId: "x1", browser, resultChars: 1000, signal: AbortSignal.timeout(5000), onOutput: () => {}, services: { browser: live } } as never;
  const run = (args: object) => tool.run(tool.schema.parse(args), ctx);
  await browser.open("t1", PAGE, AbortSignal.timeout(1000));
  expect(await run({ action: "screenshot" })).toEqual({ ok: true, output: `The page as it shows now: Title of ${PAGE} · ${PAGE}.`, image: ".cortex/browser/x1.png" });
  expect(await (await box.raw("p/t1/.cortex/browser/x1.png")).text()).toBe(PAGE);
  expect((await run({ action: "select", target: "@e1", text: "Canada" })).output).toBe('Selected "Canada".');
  expect(browser.calls).toContain('t1 {"kind":"select","target":"@e1","option":"Canada"}');
});

test("Strict asks before a browser step; Auto applies rules, then the reviewer; unattended runs stage it", async () => {
  const reviewer = fakeReviewer((c) => /Place order/.test(c.summary));
  const rule = (verdict: Rule["verdict"]): Rule => ({ id: verdict, tool: "browser", pattern: null, verdict, createdAt: 0 });
  const c: GateContext = {
    tool: "browser",
    mode: "auto",
    attended: true,
    rules: [],
    reviewer: () => reviewer,
    signal: new AbortController().signal,
    reviewMs: RECOMMENDED_LIMITS.reviewerSeconds * 1000,
  };
  const click = gateOf({ action: "click", target: "@e9", label: "Place order button" });
  const fill = gateOf({ action: "fill", target: "@e1", text: "Ann" });

  expect(await check(fill, { ...c, mode: "strict" })).toEqual({ verdict: "ask", by: "mode", reason: "Strict asks before every browser step that may change a site." });
  expect(await check(fill, { ...c, mode: "strict", attended: false })).toMatchObject({ verdict: "stage", by: "mode" });
  expect(await check(fill, c)).toMatchObject({ verdict: "run", by: "reviewer" });
  expect(await check(click, c)).toMatchObject({ verdict: "ask", by: "reviewer" });
  expect(reviewer.calls.map((x) => [x.kind, x.summary])).toEqual([
    ["browser", "browser: fill @e1"],
    ["browser", 'browser: click "Place order button"'],
  ]);
  expect(await check(fill, { ...c, rules: [rule("deny")] })).toMatchObject({ verdict: "deny", by: "rule" });
  expect(await check(fill, { ...c, mode: "strict", rules: [rule("deny")] })).toMatchObject({ verdict: "deny", by: "rule" });
  expect(await check(click, { ...c, rules: [rule("allow")] })).toMatchObject({ verdict: "run", by: "rule" });
  expect(await check(click, { ...c, reviewer: () => null })).toMatchObject({ verdict: "ask", by: "reviewer" });
});

test("a task opens a page and sees it without asking, and a click waits for approval, then runs once in the task's session and shows the page again", async () => {
  const browser = fakeBrowser({ [PAGE]: SNAPSHOT });
  const r = rig(
    [
      { text: "", calls: [{ tool: "browser", args: { action: "open", url: PAGE } }] },
      { text: "", calls: [{ tool: "browser", args: { action: "read" } }] },
      { text: "", calls: [{ tool: "browser", args: { action: "click", target: "@e2", label: "Send button" } }] },
      { text: "sent" },
    ],
    { browser },
  );
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "send the form");
  const v = await waiting(r.store, t.id);
  const tools = v.items.filter((i) => i.kind === "tool");
  expect(tools.map((i) => i.kind === "tool" && [i.state, i.output])).toEqual([
    ["ok", `Opened.\n\nTitle of ${PAGE} · ${PAGE}\n\n${SNAPSHOT}`],
    ["ok", `Title of ${PAGE} · ${PAGE}\n\n${SNAPSHOT}`],
    ["waiting", undefined],
  ]);
  expect(browser.calls).toEqual([`${t.id} open ${PAGE}`, `${t.id} snapshot`, `${t.id} snapshot`]);
  r.runner.decide(pendingAction(v), "approve");
  const done = await settled(r.store, t.id);
  expect(browser.calls.slice(-2)).toEqual([`${t.id} click @e2`, `${t.id} snapshot`]);
  expect(done.items.at(-1)).toMatchObject({ kind: "assistant", text: "sent" });
  r.close();
});

test("a reference or key that looks like an option is refused, and a missing argument says what is needed", async () => {
  const r = rig([]);
  const t = r.store.createTask({ model: "fake" });
  const ctx = { task: t, browser: fakeBrowser(), signal: new AbortController().signal, onOutput: () => {}, services: r.services } as never;
  const run = (args: object) => tool.run(tool.schema.parse(args), ctx);
  await expect(run({ action: "click", target: "--help" })).rejects.toThrow('target may not start with "-".');
  await expect(run({ action: "open" })).rejects.toThrow("open needs url.");
  r.close();
});

test("a snapshot drops empty layout wrappers and keeps their children", () => {
  expect(compactSnapshot('- main\n  - generic\n    - button "Send" [ref=e1]\n  - link "Home" [ref=e2]')).toBe('- main\n  - button "Send" [ref=e1]\n  - link "Home" [ref=e2]');
});

test("a hand-over asks while the user is there, with any rule or mode, and is refused when nobody is", async () => {
  const handover = gateOf({ action: "handover", reason: "Solve the captcha" });
  expect(handover).toEqual({ kind: "user", summary: "browser: Solve the captcha" });
  const allow: Rule = { id: "a", tool: "browser", pattern: null, verdict: "allow", createdAt: 0 };
  const c: GateContext = {
    tool: "browser",
    mode: "auto",
    attended: true,
    rules: [allow],
    reviewer: () => fakeReviewer(),
    signal: new AbortController().signal,
    reviewMs: RECOMMENDED_LIMITS.reviewerSeconds * 1000,
  };
  expect(await check(handover, c)).toEqual({ verdict: "ask", by: "mode", reason: "Only the user can do this." });
  expect(await check(handover, { ...c, attended: false })).toMatchObject({ verdict: "deny", reason: expect.stringContaining("Nobody is watching this run") });
});

test("Done on a hand-over gives the page back read; a click after the user had control asks for a fresh read", async () => {
  const browser = fakeBrowser({ [PAGE]: SNAPSHOT });
  const r = rig(
    [
      { text: "", calls: [{ tool: "browser", args: { action: "open", url: PAGE } }] },
      { text: "", calls: [{ tool: "browser", args: { action: "handover", reason: "Solve the captcha" } }] },
      { text: "back", calls: [] },
    ],
    { browser },
  );
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "get past the captcha");
  const v = await waiting(r.store, t.id);
  r.runner.decide(pendingAction(v), "approve");
  const done = await settled(r.store, t.id);
  const handed = done.items.filter((i) => i.kind === "tool").at(-1);
  expect(handed).toMatchObject({ state: "ok", output: `The user is done and handed the browser back.\n\nTitle of ${PAGE} · ${PAGE}\n\n${SNAPSHOT}` });
  r.close();
});

test("the agent waits while the user has the browser, and a click after they had it needs a fresh read", async () => {
  const browser = fakeBrowser({ [PAGE]: SNAPSHOT });
  let stale = true;
  const said: string[] = [];
  const live = { whenFree: async (_t: string, _s: AbortSignal, onWait: () => void) => onWait(), stale: () => stale, fresh: () => void (stale = false), handBack: async () => {}, refresh: () => {} };
  const ctx = { task: { id: "t1" }, browser, signal: AbortSignal.timeout(1000), onOutput: (s: string) => said.push(s), services: { browser: live } } as never;
  const run = (args: object) => tool.run(tool.schema.parse(args), ctx);
  await browser.open("t1", PAGE, AbortSignal.timeout(1000));
  await expect(run({ action: "click", target: "@e2" })).rejects.toThrow("The user used the browser since the page was last read");
  await run({ action: "read" });
  expect(await run({ action: "click", target: "@e2" })).toMatchObject({ ok: true });
  expect(said).toEqual(["Waiting while the user has the browser.\n", "Waiting while the user has the browser.\n", "Waiting while the user has the browser.\n"]);
});
