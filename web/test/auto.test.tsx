// Auto-mode pieces in a DOM: held calls are one checklist that names messages and settles into lines, gate notes say who decided, a slip names its secrets, and a reasoning-only reply offers Retry.
import { beforeAll, expect, test } from "bun:test";
import * as React from "react";
import { emptyView, type TaskView, type ToolItem } from "@cortex/shared";
import { useDom } from "./dom.ts";

const rtl = useDom();
let WaitingList: typeof import("../src/components/WaitingList.tsx").WaitingList;
let messageNames: typeof import("../src/lib/messages.ts").messageNames;
let ToolLine: typeof import("../src/components/ToolLine.tsx").ToolLine;
let Log: typeof import("../src/components/log/Log.tsx").Log;

beforeAll(async () => {
  ({ WaitingList } = await import("../src/components/WaitingList.tsx"));
  ({ messageNames } = await import("../src/lib/messages.ts"));
  ({ ToolLine } = await import("../src/components/ToolLine.tsx"));
  ({ Log } = await import("../src/components/log/Log.tsx"));
});

const staged: ToolItem = {
  kind: "tool",
  seq: 1,
  callId: "c",
  tool: "bash",
  args: { command: "gh pr merge 42" },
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
  const move: ToolItem = { ...staged, callId: "m", actionId: "a2", tool: "mcp__mail__move", args: { ids: ["12@INBOX"], to: "Archive" } };
  const flag: ToolItem = { ...staged, callId: "f", actionId: "a3", tool: "mcp__mail__flag", args: { ids: ["9@INBOX"], read: true } };
  // Another connection's tool wears no mail wording, and its output names no message.
  const other: ToolItem = { ...search, callId: "o", tool: "mcp__web__fetch", output: "9@INBOX | x | Bank | Statement" };
  expect(messageNames([other, search]).get("mail:9@INBOX")).toBeUndefined();
  const calls: unknown[] = [];
  let release!: () => void;
  const r = rtl.render(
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
  expect(r.container.textContent).toContain("Sent for review. Risky.");
  // A call on several messages opens on every one of them.
  const both = rtl.render(React.createElement(WaitingList, { items: [{ ...move, args: { ids: ["12@INBOX", "13@INBOX"], to: "Archive" } }], names: messageNames([search]) }));
  expect(both.container.querySelector("button[aria-expanded]")!.getAttribute("aria-expanded")).toBe("true");
  expect([...both.container.querySelectorAll("li li")].map((x) => x.textContent)).toEqual(["Ann <ann@example.com> · Lunch? · 12@INBOX", "13@INBOX"]);
  both.unmount();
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
    const done = rtl.render(React.createElement(ToolLine, { item: { ...staged, decision } }));
    expect(done.container.textContent).toContain(word);
    done.unmount();
  }
});

test("an open tool line says who decided and why", () => {
  const r = rtl.render(
    React.createElement(ToolLine, {
      item: { kind: "tool", seq: 1, callId: "c", tool: "bash", args: { command: "ls" }, state: "ok", output: "a", gate: { verdict: "run", by: "parser", reason: "A read-only command." } },
    }),
  );
  rtl.fireEvent.click(r.getByRole("button", { expanded: false }));
  expect(r.container.textContent).toContain("ran · read-only list");
  expect(r.container.textContent).toContain("A read-only command.");
  r.unmount();
});

test("a held email shows every recipient, the subject, its files and the whole body", () => {
  const body = "Line one.\nLine two.";
  const item = { ...staged, tool: "mcp__mail__send", args: { to: "ann@example.com", cc: "bob@example.com", bcc: "boss@example.com", subject: "Lunch", body, attach: ["out/q1.csv"] } };
  const r = rtl.render(React.createElement(WaitingList, { items: [item], names: new Map() }));
  // Its recipients and body show without a tap.
  for (const text of ["ann@example.com", "bob@example.com", "boss@example.com", "Lunch", "out/q1.csv"]) expect(r.getAllByText(text).length).toBeGreaterThan(0);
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
  const r = rtl.render(React.createElement(Log, { view, onRetry: async (seq: number, text: string) => void retried.push([seq, text]) }));
  expect(r.getByText("Reasoning")).toBeTruthy();
  expect(r.getByText("No reply text")).toBeTruthy();
  await rtl.act(async () => void rtl.fireEvent.click(r.getByText("Retry")));
  expect(retried).toEqual([[1, "why?"]]);
  r.unmount();

  const answered = rtl.render(React.createElement(Log, { view: { ...view, items: [...view.items, { kind: "assistant", seq: 3, at: Date.now(), text: "Because.", thinking: "" }] } }));
  expect(answered.queryByText("No reply text")).toBeNull();
  answered.unmount();
});

test("a failed run the user's message started offers Retry; one a notice started does not, as a retry would drop everything since that message", () => {
  const user = { kind: "user" as const, seq: 1, at: 1, text: "Check the build" };
  const error = { kind: "error" as const, seq: 9, text: "The operation timed out." };
  const log = (items: TaskView["items"]) => rtl.render(React.createElement(Log, { view: { ...emptyView(), status: "error", items }, onRetry: async () => {} }));
  const own = log([user, error]);
  expect(own.queryByText("Retry")).not.toBeNull();
  own.unmount();
  const woken = log([user, { kind: "assistant", seq: 2, at: 2, text: "Green." }, { kind: "notice", seq: 3, at: 3, source: "schedule", text: "Follow-up: check again" }, error]);
  expect(woken.queryByText("Retry")).toBeNull();
  woken.unmount();
});
