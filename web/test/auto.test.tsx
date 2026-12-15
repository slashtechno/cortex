// Auto-mode pieces in a DOM: staged calls apply once and settle into a line, gate notes say who decided, a slip names its secrets, and a reasoning-only reply offers Retry.
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { TaskView, ToolItem } from "@cortex/shared";
import { installDom } from "./dom.ts";

let dom: ReturnType<typeof installDom>;
let rtl: typeof import("@testing-library/react/pure");
let React: typeof import("react");
let Router: typeof import("react-router");
let Query: typeof import("@tanstack/react-query");
let StagedItem: typeof import("../src/components/StagedItem.tsx").StagedItem;
let ToolLine: typeof import("../src/components/ToolLine.tsx").ToolLine;
let ToolArgs: typeof import("../src/components/ToolLine.tsx").ToolArgs;
let Log: typeof import("../src/routes/Task.tsx").Log;
let ModeSwitch: typeof import("../src/components/ModeSwitch.tsx").ModeSwitch;
let Toast: typeof import("@base-ui/react/toast").Toast;

beforeAll(async () => {
  dom = installDom();
  rtl = await import("@testing-library/react/pure");
  React = await import("react");
  Router = await import("react-router");
  Query = await import("@tanstack/react-query");
  ({ StagedItem } = await import("../src/components/StagedItem.tsx"));
  ({ ToolLine, ToolArgs } = await import("../src/components/ToolLine.tsx"));
  ({ Log } = await import("../src/routes/Task.tsx"));
  ({ ModeSwitch } = await import("../src/components/ModeSwitch.tsx"));
  ({ Toast } = await import("@base-ui/react/toast"));
});
afterAll(async () => {
  rtl.cleanup();
  await dom.uninstall();
});

const wrap = (node: React.ReactNode) =>
  rtl.render(
    React.createElement(
      Query.QueryClientProvider,
      { client: new Query.QueryClient({ defaultOptions: { queries: { enabled: false } } }) },
      React.createElement(Toast.Provider, null, React.createElement(Router.MemoryRouter, null, node)),
    ),
  );

const staged: ToolItem = {
  kind: "tool",
  seq: 1,
  callId: "c",
  tool: "bash",
  args: { command: "gh pr merge 42", secrets: ["GITHUB_TOKEN"] },
  state: "staged",
  actionId: "a1",
  gate: { verdict: "stage", by: "reviewer", reason: "Sent for review. Risky." },
};

test("a staged call shows its command, secrets and reason; Apply is sent once while busy; settled ones are plain lines", async () => {
  const calls: string[] = [];
  let release!: () => void;
  const r = wrap(
    React.createElement(StagedItem, {
      item: staged,
      onDecide: (_id: string, d: "apply" | "discard") => (calls.push(d), new Promise<{ state: string }>((res) => (release = () => res({ state: "approved" })))),
    }),
  );
  expect(r.container.textContent).toContain("gh pr merge 42");
  expect(r.container.textContent).toContain("GITHUB_TOKEN");
  expect(r.container.textContent).toContain("Sent for review. Risky.");
  await rtl.act(async () => void rtl.fireEvent.click(r.getByText("Apply")));
  rtl.fireEvent.click(r.getByText("Applying"));
  expect(calls).toEqual(["apply"]);
  await rtl.act(async () => release());
  r.unmount();

  for (const [decision, word] of [
    ["denied", "Discarded"],
    ["expired", "Expired"],
  ] as const) {
    const done = wrap(React.createElement(StagedItem, { item: { ...staged, decision } }));
    expect(done.container.textContent).toContain(word);
    expect(done.queryByText("Apply")).toBeNull();
    done.unmount();
  }
});

test("an open tool line says who decided and why", () => {
  const r = wrap(
    React.createElement(ToolLine, {
      item: { kind: "tool", seq: 1, callId: "c", tool: "bash", args: { command: "ls" }, state: "ok", output: "a", gate: { verdict: "run", by: "parser", reason: "A read-only command." } },
    }),
  );
  rtl.fireEvent.click(r.getByRole("button", { expanded: false }));
  expect(r.container.textContent).toContain("ran · read-only list");
  expect(r.container.textContent).toContain("A read-only command.");
  r.unmount();
  const a = wrap(React.createElement(ToolArgs, { item: { ...staged, state: "waiting" } }));
  expect(a.container.textContent).toContain("Secrets · GITHUB_TOKEN");
  a.unmount();
});

test("a staged email shows every recipient, the subject and the whole body", () => {
  const body = "Line one.\nLine two.";
  const r = wrap(
    React.createElement(StagedItem, {
      item: { ...staged, tool: "mcp__mail__send", args: { to: "ann@example.com", cc: "bob@example.com", bcc: "boss@example.com", subject: "Lunch", body } },
    }),
  );
  expect(r.getByText("Send this email")).toBeTruthy();
  for (const text of ["ann@example.com", "bob@example.com", "boss@example.com", "Lunch"]) expect(r.getByText(text)).toBeTruthy();
  expect(r.container.querySelector("pre")?.textContent).toBe(body);
  r.unmount();
});

test("a run that ended on reasoning alone shows Reasoning, No reply text and a Retry of the last message", async () => {
  const retried: [number, string][] = [];
  const view: TaskView = {
    seq: 3,
    epoch: 0,
    status: "idle",
    run: null,
    live: null,
    usage: { input: 0, cached: 0, output: 0 },
    asks: [],
    context: null,
    earlier: 0,
    items: [
      { kind: "user", seq: 1, at: Date.now(), text: "why?" },
      { kind: "assistant", seq: 2, at: Date.now(), text: "", thinking: "hmm" },
    ],
  };
  const r = wrap(React.createElement(Log, { view, onRetry: async (seq: number, text: string) => void retried.push([seq, text]) }));
  expect(r.getByText("Reasoning")).toBeTruthy();
  expect(r.getByText("No reply text")).toBeTruthy();
  await rtl.act(async () => void rtl.fireEvent.click(r.getByText("Retry")));
  expect(retried).toEqual([[1, "why?"]]);
  r.unmount();

  const answered = wrap(React.createElement(Log, { view: { ...view, items: [...view.items, { kind: "assistant", seq: 3, at: Date.now(), text: "Because.", thinking: "" }] } }));
  expect(answered.queryByText("No reply text")).toBeNull();
  answered.unmount();
});

test("the mode switch shows the pending choice and an error that keeps the old mode", async () => {
  const r = wrap(React.createElement(ModeSwitch, { value: "strict", onChange: () => Promise.reject(new Error("No such task")) }));
  await rtl.act(async () => void rtl.fireEvent.click(r.getByText("Auto")));
  expect(r.getByRole("alert").textContent).toBe("No such task");
  expect(r.getByText("Strict").getAttribute("aria-checked")).toBe("true");
  r.unmount();
});
