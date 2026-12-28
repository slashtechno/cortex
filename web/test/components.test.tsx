// Components in a DOM: a tool line shows its job's end and the files it changed; Confirm keeps the dialog open with the error; zen hides steps.
import { beforeAll, expect, test } from "bun:test";
import * as React from "react";
import type { ScheduleSummary, ToolItem } from "@cortex/shared";
import { STORED } from "../src/lib/stored.ts";
import { useDom } from "./dom.ts";

const rtl = useDom();
let ToolLine: typeof import("../src/components/ToolLine.tsx").ToolLine;
let Composer: typeof import("../src/components/Composer.tsx").Composer;
let FollowUpForm: typeof import("../src/components/FollowUpForm.tsx").FollowUpForm;
let impactText: typeof import("../src/components/DeleteConfirm.tsx").impactText;
let Log: typeof import("../src/components/log/Log.tsx").Log;
let emptyView: typeof import("@cortex/shared").emptyView;
let ApprovalItem: typeof import("../src/components/Slip.tsx").ApprovalItem;
let FileLinks: typeof import("../src/lib/panel.ts").FileLinks;
let LoadEarlier: typeof import("../src/components/LoadEarlier.tsx").LoadEarlier;

beforeAll(async () => {
  ({ ToolLine } = await import("../src/components/ToolLine.tsx"));
  ({ Composer } = await import("../src/components/Composer.tsx"));
  ({ FollowUpForm } = await import("../src/components/FollowUpForm.tsx"));
  ({ impactText } = await import("../src/components/DeleteConfirm.tsx"));
  ({ Log } = await import("../src/components/log/Log.tsx"));
  ({ emptyView } = await import("@cortex/shared"));
  ({ ApprovalItem } = await import("../src/components/Slip.tsx"));
  ({ FileLinks } = await import("../src/lib/panel.ts"));
  ({ LoadEarlier } = await import("../src/components/LoadEarlier.tsx"));
});

const item = (o: Partial<ToolItem>): ToolItem => ({
  kind: "tool",
  seq: 1,
  callId: "c",
  tool: "bash",
  args: { command: "sleep 20; echo done", background: true },
  state: "ok",
  output: "Started job j_1.",
  ...o,
});

test("a tool line that started a job runs on the rail until the job ends, then shows the exit code and duration", () => {
  const running = rtl.render(React.createElement(ToolLine, { item: item({ job: { id: "j_1", state: "running" } }) }));
  expect(running.container.textContent).toContain("Running");
  expect(running.getByText("Stop")).not.toBeNull();
  running.unmount();

  const done = rtl.render(React.createElement(ToolLine, { item: item({ job: { id: "j_1", state: "done", exitCode: 0, ms: 20_140 } }) }));
  expect(done.container.textContent).toContain("exit 0 · 20s");
  done.unmount();
});

test("files a call changed are listed under it, linking into Files", () => {
  const files = ["tasks/t_1/a.csv", "tasks/t_1/b.csv", "tasks/t_1/c.csv", "tasks/t_1/d.csv"];
  const r = rtl.render(React.createElement(ToolLine, { item: item({ args: { command: "unzip x" }, filesChanged: files }) }));
  expect(r.container.textContent).toContain("4 files changed");
  expect(r.getByText("a.csv").getAttribute("href")).toBe(`/files?file=${encodeURIComponent(files[0]!)}`);
  // The rest are one tap away, not a bare count.
  rtl.fireEvent.click(r.getByText("1 more"));
  expect(r.getByText("d.csv").getAttribute("href")).toBe(`/files?file=${encodeURIComponent(files[3]!)}`);
  r.unmount();
});

test("a read of another task links to it, at the message the read started from", () => {
  const linked = rtl.render(React.createElement(ToolLine, { item: item({ tool: "read_task", args: { task: "[Garden](/t/t_1#42)" }, output: "" }) }));
  expect(linked.getByText('Read "Untitled" from #42').getAttribute("href")).toBe("/t/t_1#42");
  linked.unmount();
  const from = rtl.render(React.createElement(ToolLine, { item: item({ tool: "read_task", args: { task: "t_1", from: 7 }, output: "" }) }));
  expect(from.getByText('Read "Untitled" from #7').getAttribute("href")).toBe("/t/t_1#7");
  from.unmount();
  const top = rtl.render(React.createElement(ToolLine, { item: item({ tool: "read_task", args: { task: "/t/t_1#9", from: 0 }, output: "" }) }));
  expect(top.getByText('Read "Untitled"').getAttribute("href")).toBe("/t/t_1");
  top.unmount();
});

test("the delete confirmation counts what goes", () => {
  expect(impactText({ projects: ["p"] }, { tasks: 2, apps: ["notes", "herbs"], runningJobs: 1, files: 14, bytes: 482_113, memories: 0, schedules: 2 })).toBe(
    "Deletes its 2 tasks and their logs. Keeps the apps notes and herbs. Stops 1 running job. Deletes 2 schedules. Moves 14 files (482 kB) to Trash.",
  );
  expect(impactText({ tasks: ["t"] }, { tasks: 1, apps: ["notes"], runningJobs: 0, files: 0, bytes: 0, memories: 0, schedules: 0 })).toBe(
    "Deletes the task and its log. Keeps the app notes. No files to move to Trash.",
  );
});

test("files picked in a second batch attach even though the browser empties the picker's list when its value is reset", () => {
  const view = rtl.render(React.createElement(Composer, { placeholder: "Message", draft: STORED.edit(crypto.randomUUID(), ""), attach: true, onSend: async () => {} }));
  const input = view.container.querySelector("input[type=file]") as HTMLInputElement;
  const pick = (names: string[]) => {
    const list = names.map((n) => new File(["x"], n));
    Object.defineProperty(input, "files", { value: list, configurable: true });
    // Resetting the value empties the FileList in place, as browsers do.
    Object.defineProperty(input, "value", { get: () => "", set: () => void (list.length = 0), configurable: true });
    rtl.fireEvent.change(input);
  };
  pick(["a.pdf", "b.pdf", "c.pdf"]);
  pick(["d.pdf", "e.pdf"]);
  pick(["f.pdf"]);
  expect(view.getByLabelText("Attached files").children).toHaveLength(6);
});

test("a long paste attaches as a text file, a short one stays text, and a message over the limit says so", () => {
  const view = rtl.render(React.createElement(Composer, { placeholder: "Message", draft: STORED.edit(crypto.randomUUID(), ""), attach: true, onSend: async () => {} }));
  const box = view.getByLabelText("Message") as HTMLTextAreaElement;
  const paste = (text: string) => rtl.fireEvent.paste(box, { clipboardData: { getData: () => text, files: [], types: ["text/plain"] } });
  paste("short");
  expect(view.queryByLabelText("Attached files")).toBeNull();
  paste("x".repeat(20_000));
  expect(view.getByLabelText("Attached files").textContent).toMatch(/pasted-\d{6}\.txt/);
  rtl.fireEvent.change(box, { target: { value: "y".repeat(100_001) } });
  expect(view.container.textContent).toContain("Too long to send");
  expect((view.getByLabelText("Send") as HTMLButtonElement).disabled).toBe(true);
});

test("typing before the first pick does not lose the picked files", () => {
  const view = rtl.render(React.createElement(Composer, { placeholder: "Message", draft: STORED.edit(crypto.randomUUID(), ""), attach: true, onSend: async () => {} }));
  const input = view.container.querySelector("input[type=file]") as HTMLInputElement;
  rtl.fireEvent.change(view.getByLabelText("Message"), { target: { value: "hi" } });
  const list = [new File(["x"], "a.pdf"), new File(["x"], "b.pdf")];
  Object.defineProperty(input, "files", { value: list, configurable: true });
  Object.defineProperty(input, "value", { get: () => "", set: () => void (list.length = 0), configurable: true });
  rtl.fireEvent.change(input);
  expect(view.getByLabelText("Attached files").children).toHaveLength(2);
});

test("while a send is running the box is read-only and takes no files, and what was sent is then cleared", async () => {
  let finish!: () => void;
  const view = rtl.render(React.createElement(Composer, { placeholder: "Message", draft: STORED.edit(crypto.randomUUID(), ""), attach: true, onSend: () => new Promise<void>((ok) => (finish = ok)) }));
  const input = view.container.querySelector("input[type=file]") as HTMLInputElement;
  const text = view.getByLabelText("Message") as HTMLTextAreaElement;
  rtl.fireEvent.change(text, { target: { value: "hi" } });
  Object.defineProperty(input, "files", { value: [new File(["x"], "a.pdf")], configurable: true });
  rtl.fireEvent.change(input);
  rtl.fireEvent.submit(text.closest("form")!);
  await rtl.waitFor(() => expect(text.readOnly).toBe(true));
  Object.defineProperty(input, "files", { value: [new File(["x"], "late.pdf")], configurable: true });
  rtl.fireEvent.change(input);
  expect((view.getByLabelText("Attach files") as HTMLButtonElement).disabled).toBe(true);
  expect(view.getByLabelText("Attached files").children).toHaveLength(1);
  finish();
  await rtl.waitFor(() => expect(text.value).toBe(""));
  expect(view.queryByLabelText("Attached files")).toBeNull();
  expect(text.readOnly).toBe(false);
});

test("hiding steps leaves the messages, the replies and a call waiting on the user, without reasoning", () => {
  const view = {
    ...emptyView(),
    status: "waiting" as const,
    items: [
      { kind: "user" as const, seq: 1, at: Date.now(), text: "Tidy the inbox" },
      { kind: "assistant" as const, seq: 2, at: Date.now(), text: "", thinking: "List the mail first." },
      item({ seq: 3, callId: "a", args: { command: "ls mail" }, output: "12 files" }),
      item({ seq: 4, callId: "b", args: { command: "cat mail/1" }, output: "hello" }),
      { kind: "assistant" as const, seq: 5, at: Date.now(), text: "Twelve messages; archiving the old ones.", thinking: "Most are old." },
      item({ seq: 6, callId: "c", args: { command: "mv mail/1 archive/" }, state: "waiting", actionId: "act_1" }),
    ],
  };
  const full = rtl.render(React.createElement(Log, { view }));
  expect(full.container.textContent).toContain("Ran 2 commands");
  expect(full.container.textContent).toContain("Reasoning");
  full.unmount();

  const zen = rtl.render(React.createElement(Log, { view, zen: true }));
  const text = zen.container.textContent ?? "";
  expect(text).toContain("Tidy the inbox");
  expect(text).toContain("Twelve messages");
  expect(text).toContain("mv mail/1 archive/");
  expect(text).not.toContain("Ran 2 commands");
  expect(text).not.toContain("ls mail");
  expect(text).not.toContain("Reasoning");
  zen.unmount();
});

test("a hand-over asks in the agent's words, opens the browser, and answers Done or Skip", async () => {
  let opened = 0;
  const decided: string[] = [];
  const handover = item({ tool: "browser", args: { action: "handover", reason: "Solve the captcha" }, state: "waiting", actionId: "act_9", output: undefined });
  const links = { folder: "tasks/t_1", known: new Set<string>(), open: () => {}, browser: () => void opened++ };
  const view = rtl.render(
    React.createElement(
      FileLinks.Provider,
      { value: links },
      React.createElement(ApprovalItem, { item: handover, onDecide: async (_id: string, d: "approve" | "deny") => (decided.push(d), d === "approve" ? "approved" : "denied") }),
    ),
  );
  expect(view.container.textContent).toContain("Solve the captcha");
  expect(view.queryByText("Approve")).toBeNull();
  rtl.fireEvent.click(view.getByText("Open browser"));
  expect(opened).toBe(1);
  rtl.fireEvent.click(view.getByText("Done"));
  await rtl.waitFor(() => expect(decided).toEqual(["approve"]));
});

test("Load earlier is absent with nothing older, then pages back, staying disabled while the page loads", async () => {
  expect(rtl.render(React.createElement(LoadEarlier, { earlier: 0, load: async () => {} })).container.textContent).toBe("");
  let finish!: () => void;
  let loads = 0;
  const view = rtl.render(React.createElement(LoadEarlier, { earlier: 4, load: () => (loads++, new Promise<void>((ok) => (finish = ok))) }));
  rtl.fireEvent.click(view.getByText("Load earlier"));
  const loading = (await rtl.waitFor(() => view.getByText("Loading"))).closest("button") as HTMLButtonElement;
  expect(loading.disabled).toBe(true);
  // A second tap while the page is in flight would ask for it twice.
  rtl.fireEvent.click(loading);
  finish();
  await rtl.waitFor(() => expect(view.getByText("Load earlier")).toBeTruthy());
  expect(loads).toBe(1);
});

test("a linked entry older than the window loads pages on its own; a failure says so and waits for a tap", async () => {
  let loads = 0;
  const view = rtl.render(React.createElement(LoadEarlier, { earlier: 4, want: true, load: () => (loads++, Promise.reject(new Error("offline"))) }));
  await rtl.waitFor(() => expect(view.getByRole("alert").textContent).toBe("offline"));
  expect(view.getByText("Load earlier")).toBeTruthy();
  expect(loads).toBe(1);
  rtl.fireEvent.click(view.getByText("Load earlier"));
  await rtl.waitFor(() => expect(loads).toBe(2));
});

test("Always allow on a connection's card sets the tool by its own name, not the one the model calls", async () => {
  const sent: string[] = [];
  const row = { id: "c_1", name: "places", tools: [{ name: "suggest.change", toolName: "mcp__places__suggest_change" }] };
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") sent.push(`${url} ${init.body}`);
    return Response.json([row]);
  }) as unknown as typeof fetch;
  const waiting = item({ tool: "mcp__places__suggest_change", args: {}, state: "waiting", actionId: "a_1", gate: { verdict: "ask", by: "connection", reason: "" } });
  const view = rtl.render(React.createElement(ApprovalItem, { item: waiting, onDecide: async () => (sent.push("approve"), "approved" as const) }));
  rtl.fireEvent.click(view.getByText("Always allow"));
  // It asks by default, so it is confirmed first.
  expect(sent).toEqual([]);
  rtl.fireEvent.click(await view.findByText("Allow and run"));
  await rtl.waitFor(() => expect(sent).toEqual(['/api/connections/c_1/tools/suggest.change {"policy":"allow"}', "approve"]));
});

test("moving a follow-up to another time keeps the title it was given", async () => {
  const saved: { title?: string }[] = [];
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") saved.push(JSON.parse(String(init.body)));
    return Response.json({ text: "", next: [] });
  }) as unknown as typeof fetch;
  const schedule = {
    id: "w_1",
    title: "Check the build",
    instruction: "Read the CI log and say what failed",
    timing: { kind: "once", at: Date.now() + 3_600_000 },
    targetTaskId: "t_1",
  } as ScheduleSummary;
  const view = rtl.render(React.createElement(FollowUpForm, { taskId: "t_1", schedule, onDone: () => {} }));
  rtl.fireEvent.submit(view.container.querySelector("form")!);
  await rtl.waitFor(() => expect(saved.map((s) => s.title)).toEqual(["Check the build"]));
});

test("a double click on Send during a run sends once and does not land on Stop", async () => {
  let stops = 0;
  const view = rtl.render(React.createElement(Composer, { placeholder: "Reply", draft: STORED.edit(crypto.randomUUID(), ""), running: true, onStop: () => void stops++, onSend: async () => {} }));
  rtl.fireEvent.change(view.getByLabelText("Message"), { target: { value: "also this" } });
  rtl.fireEvent.click(view.getByLabelText("Send"), { detail: 1 });
  const stop = await view.findByLabelText("Stop run");
  rtl.fireEvent.click(stop, { detail: 2 });
  expect(stops).toBe(0);
  rtl.fireEvent.click(stop, { detail: 1 });
  expect(stops).toBe(1);
});
