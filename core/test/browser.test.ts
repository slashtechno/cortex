// The browser tool against a fake browser: opening and reading run, clicks, typing and keys ask in Strict and go to the reviewer in Auto.
import { expect, test } from "bun:test";
import type { Rule } from "@cortex/shared";
import { check, type GateContext } from "../src/gate/index.ts";
import { fakeReviewer } from "../src/adapters/fake/web.ts";
import { fakeBrowser } from "../src/adapters/fake/browser.ts";
import { compactSnapshot } from "../src/adapters/browser/index.ts";
import { builtinTools } from "../src/tools/index.ts";
import { pendingAction, rig, settled, waiting } from "./helpers.ts";

const tool = builtinTools().get("browser")!;
const gateOf = (args: object) => tool.gate(tool.schema.parse(args));
const PAGE = "https://example.com/";
const SNAPSHOT = '- main\n  - textbox "Name" [ref=e1]\n  - button "Send" [ref=e2]';

test("opening, reading and going back need no decision; clicks, typing and keys are browser steps for the gate", () => {
  for (const a of [{ action: "open", url: PAGE }, { action: "read" }, { action: "back" }]) expect(gateOf(a)).toBeNull();
  expect(gateOf({ action: "click", target: "@e2", label: "Send button" })).toEqual({
    kind: "browser",
    action: "click",
    summary: 'browser: click "Send button"',
    args: { action: "click", target: "@e2", label: "Send button" },
  });
  expect(gateOf({ action: "fill", target: "@e1", text: "Ann" })).toMatchObject({ kind: "browser", summary: "browser: fill @e1", args: { text: "Ann" } });
  expect(gateOf({ action: "press", key: "Enter" })).toMatchObject({ kind: "browser", summary: "browser: press Enter" });
});

test("Strict asks before a browser step; Auto applies rules, then the reviewer; unattended runs stage it", async () => {
  const reviewer = fakeReviewer((c) => /Place order/.test(c.summary));
  const rule = (verdict: Rule["verdict"]): Rule => ({ id: verdict, tool: "browser", pattern: null, verdict, createdAt: 0 });
  const c: GateContext = { tool: "browser", mode: "auto", attended: true, rules: [], reviewer: () => reviewer, signal: new AbortController().signal };
  const click = gateOf({ action: "click", target: "@e9", label: "Place order button" });
  const fill = gateOf({ action: "fill", target: "@e1", text: "Ann" });

  expect(await check(fill, { ...c, mode: "strict" })).toEqual({ verdict: "ask", by: "mode", reason: "Strict asks before every click, key press or typed text in the browser." });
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

test("a task opens and reads a page without asking, and a click waits for approval, then runs once in the task's session", async () => {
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
    ["ok", `Opened Title of ${PAGE} · ${PAGE}. Read the page to see it.`],
    ["ok", `Title of ${PAGE} · ${PAGE}\n\n${SNAPSHOT}`],
    ["waiting", undefined],
  ]);
  // A step that moves or changes the page is followed by a screenshot for the user; a read is not.
  expect(browser.calls).toEqual([`${t.id} open ${PAGE}`, `${t.id} screenshot`, `${t.id} snapshot`]);
  const open = tools[0]!.kind === "tool" ? tools[0]!.shot : undefined;
  expect(open).toMatch(new RegExp(`^projects/home/${t.id}/\\.cortex/browser/.+\\.png$`));
  expect(tools[1]!.kind === "tool" && tools[1]!.shot).toBeUndefined();
  expect(await (await r.box.raw(open!)).text()).toBe(`png of ${PAGE}`);
  r.runner.decide(pendingAction(v), "approve");
  const done = await settled(r.store, t.id);
  expect(browser.calls.slice(-2)).toEqual([`${t.id} click @e2`, `${t.id} screenshot`]);
  expect(done.items.at(-1)).toMatchObject({ kind: "assistant", text: "sent" });
  r.close();
});

test("a reference or key that looks like an option is refused, and a missing argument says what is needed", async () => {
  const r = rig([]);
  const t = r.store.createTask({ model: "fake" });
  const ctx = { task: t, browser: fakeBrowser(), signal: new AbortController().signal } as never;
  const run = (args: object) => tool.run(tool.schema.parse(args), ctx);
  await expect(run({ action: "click", target: "--help" })).rejects.toThrow('target may not start with "-".');
  await expect(run({ action: "open" })).rejects.toThrow("open needs url.");
  r.close();
});

test("a snapshot drops empty layout wrappers and keeps their children", () => {
  expect(compactSnapshot('- main\n  - generic\n    - button "Send" [ref=e1]\n  - link "Home" [ref=e2]')).toBe('- main\n  - button "Send" [ref=e1]\n  - link "Home" [ref=e2]');
});
