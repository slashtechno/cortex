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

test("Resume is offered once a run failed, was stopped or only reasoned, and not after a reply or while one goes", async () => {
  let resumed = 0;
  const user = { kind: "user" as const, seq: 1, at: Date.now(), text: "why?" };
  const thought = { kind: "assistant" as const, seq: 2, at: Date.now(), text: "", thinking: "hmm" };
  const log = (v: Partial<TaskView>) => rtl.render(React.createElement(Log, { view: { ...emptyView(), ...v }, onResume: async () => void resumed++ }));

  const silent = log({ items: [user, thought] });
  expect(silent.getByText("Reasoning")).toBeTruthy();
  expect(silent.getByText("No reply text")).toBeTruthy();
  await rtl.act(async () => void rtl.fireEvent.click(silent.getByText("Resume")));
  expect(resumed).toBe(1);
  silent.unmount();

  // A child that ended after the stop reports below it, which must not take the button away.
  const stopped = log({
    unfinished: true,
    items: [user, { kind: "notice", seq: 3, at: 3, source: "system", text: "Stopped." }, { kind: "notice", seq: 4, at: 4, source: "child", text: "Child task stopped" }],
  });
  expect(stopped.queryByText("Resume")).not.toBeNull();
  stopped.unmount();

  const answered = log({ items: [user, { ...thought, text: "Because." }] });
  expect(answered.queryByText("Resume")).toBeNull();
  answered.unmount();
  const running = log({ items: [user, thought], run: { id: "r", trigger: "message", model: "m" }, status: "running" });
  expect(running.queryByText("Resume")).toBeNull();
  running.unmount();
});
