// Auto-mode pieces in a DOM: held calls are one checklist that names messages and settles into lines, gate notes say who decided, a slip names its secrets, and a reasoning-only reply offers Retry.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { emptyView, type TaskView, type ToolItem } from "@cortex/shared";
import { installDom } from "./dom.ts";

let dom: ReturnType<typeof installDom>;
let rtl: typeof import("@testing-library/react/pure");
let React: typeof import("react");
let Router: typeof import("react-router");
let Query: typeof import("@tanstack/react-query");
let WaitingList: typeof import("../src/components/WaitingList.tsx").WaitingList;
let messageNames: typeof import("../src/lib/waiting.ts").messageNames;
let ToolLine: typeof import("../src/components/ToolLine.tsx").ToolLine;
let ToolArgs: typeof import("../src/components/log/ToolArgs.tsx").ToolArgs;
let Log: typeof import("../src/components/log/Log.tsx").Log;
let ModeSwitch: typeof import("../src/components/ModeSwitch.tsx").ModeSwitch;
let Toast: typeof import("@base-ui/react/toast").Toast;

beforeAll(async () => {
  dom = installDom();
  rtl = await import("@testing-library/react/pure");
  React = await import("react");
  Router = await import("react-router");
  Query = await import("@tanstack/react-query");
  ({ WaitingList } = await import("../src/components/WaitingList.tsx"));
  ({ messageNames } = await import("../src/lib/waiting.ts"));
  ({ ToolLine } = await import("../src/components/ToolLine.tsx"));
  ({ ToolArgs } = await import("../src/components/log/ToolArgs.tsx"));
  ({ Log } = await import("../src/components/log/Log.tsx"));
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

test("held calls are one checklist: a message is named by the search that found it, details open per row, and Approve sends the ticked ones and denies the rest once", async () => {
  const search: ToolItem = {
    kind: "tool",
    seq: 0,
    callId: "s",
    tool: "mcp__mail__search",
    args: {},
    state: "ok",
    output: "INBOX, newest first (id | date | from | subject | state):\n12@INBOX | 2026-03-02 10:00 | Ann <ann@example.com> | Lunch? | unread",
  };
  const move: ToolItem = { ...staged, callId: "m", actionId: "a2", tool: "mcp__mail__move", args: { id: "12@INBOX", to: "Archive" } };
  const flag: ToolItem = { ...staged, callId: "f", actionId: "a3", tool: "mcp__mail__flag", args: { id: "9@INBOX", read: true } };
  // Another connection's tool wears no mail wording, and its output names no message.
  const other: ToolItem = { ...search, callId: "o", tool: "mcp__web__fetch", output: "9@INBOX | x | Bank | Statement" };
  expect(messageNames([other, search]).get("mail:9@INBOX")).toBeUndefined();
  const calls: unknown[] = [];
  let release!: () => void;
  const r = wrap(
    React.createElement(WaitingList, {
      items: [staged, move, flag],
      names: messageNames([search, staged, move, flag]),
      onDecide: (d) => (calls.push(d), new Promise<{ count: number }>((res) => (release = () => res({ count: 3 })))),
    }),
  );
  expect(r.container.textContent).toContain("3 waiting for you");
  expect(r.container.textContent).toContain("Move to Archive in mail Ann <ann@example.com> · Lunch? · 12@INBOX");
  expect(r.container.textContent).toContain("Mark read in mail 9@INBOX");
  // A command opens on its details; a move or flag the line spells out in full does not.
  expect([...r.container.querySelectorAll("button[aria-expanded]")].map((b) => b.getAttribute("aria-expanded"))).toEqual(["true", "false", "false"]);
  expect(r.container.textContent).toContain("GITHUB_TOKEN");
  expect(r.container.textContent).toContain("Sent for review. Risky.");
  rtl.fireEvent.click(r.getByRole("checkbox", { name: "Mark read in mail: 9@INBOX" }));
  await rtl.act(async () => void rtl.fireEvent.click(r.getByText("Approve 2, deny 1")));
  rtl.fireEvent.click(r.getByText("Approving"));
  expect(calls).toEqual([{ approve: ["a1", "a2"], deny: ["a3"] }]);
  await rtl.act(async () => release());
  r.unmount();

  for (const [decision, word] of [
    ["denied", "Denied"],
    ["expired", "Not run"],
  ] as const) {
    const done = wrap(React.createElement(ToolLine, { item: { ...staged, decision } }));
    expect(done.container.textContent).toContain(word);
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

test("a held email shows every recipient, the subject and the whole body", () => {
  const body = "Line one.\nLine two.";
  const item = { ...staged, tool: "mcp__mail__send", args: { to: "ann@example.com", cc: "bob@example.com", bcc: "boss@example.com", subject: "Lunch", body } };
  const r = wrap(React.createElement(WaitingList, { items: [item], names: new Map() }));
  // Its recipients and body show without a tap.
  for (const text of ["ann@example.com", "bob@example.com", "boss@example.com", "Lunch"]) expect(r.getAllByText(text).length).toBeGreaterThan(0);
  expect(r.container.querySelector("pre")?.textContent).toBe(body);
  expect(r.getByText("Approve")).toBeTruthy();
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

test("a failed run the user's message started offers Retry; one a notice started does not, as a retry would drop everything since that message", () => {
  const user = { kind: "user" as const, seq: 1, at: 1, text: "Check the build" };
  const error = { kind: "error" as const, seq: 9, text: "The operation timed out." };
  const log = (items: TaskView["items"]) => wrap(React.createElement(Log, { view: { ...emptyView(), status: "error", items }, onRetry: async () => {} }));
  const own = log([user, error]);
  expect(own.queryByText("Retry")).not.toBeNull();
  own.unmount();
  const woken = log([user, { kind: "assistant", seq: 2, at: 2, text: "Green." }, { kind: "notice", seq: 3, at: 3, source: "schedule", text: "Follow-up: check again" }, error]);
  expect(woken.queryByText("Retry")).toBeNull();
  woken.unmount();
});

test("the mode switch shows the pending choice and an error that keeps the old mode", async () => {
  const r = wrap(React.createElement(ModeSwitch, { value: "strict", onChange: () => Promise.reject(new Error("No such task")) }));
  await rtl.act(async () => void rtl.fireEvent.click(r.getByText("Auto")));
  expect(r.getByRole("alert").textContent).toBe("No such task");
  expect(r.getByText("Strict").getAttribute("aria-checked")).toBe("true");
  r.unmount();
});
