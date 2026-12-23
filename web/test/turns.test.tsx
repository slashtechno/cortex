// The log's turns, the user's message with its attached files, where a "Needs you" row comes from, and state that must not cross tasks.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import type { NeedsYou, StreamFrame, TaskSummary, TaskView } from "@cortex/shared";
import { installDom } from "./dom.ts";

class FakeEventSource {
  static CLOSED = 2;
  static all: FakeEventSource[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  constructor(readonly url: string) {
    FakeEventSource.all.push(this);
  }
  addEventListener() {}
  close() {
    this.readyState = 2;
  }
  send(f: StreamFrame) {
    this.onmessage?.({ data: JSON.stringify(f) });
  }
}

let dom: ReturnType<typeof installDom>;
let rtl: typeof import("@testing-library/react/pure");
let React: typeof import("react");
let Router: typeof import("react-router");
let Query: typeof import("@tanstack/react-query");
let Log: typeof import("../src/components/log/Log.tsx").Log;
let NeedsYouList: typeof import("../src/components/NeedsYou.tsx").NeedsYouList;
let hooks: typeof import("../src/lib/hooks.ts");
let ZoneContext: typeof import("../src/lib/time.ts").ZoneContext;
let Toast: typeof import("@base-ui/react/toast").Toast;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  dom = installDom();
  (globalThis as Record<string, unknown>).EventSource = FakeEventSource;
  rtl = await import("@testing-library/react/pure");
  React = await import("react");
  Router = await import("react-router");
  Query = await import("@tanstack/react-query");
  ({ Log } = await import("../src/components/log/Log.tsx"));
  ({ NeedsYouList } = await import("../src/components/NeedsYou.tsx"));
  hooks = await import("../src/lib/hooks.ts");
  ({ ZoneContext } = await import("../src/lib/time.ts"));
  ({ Toast } = await import("@base-ui/react/toast"));
});
afterAll(async () => {
  rtl.cleanup();
  delete (globalThis as Record<string, unknown>).EventSource;
  globalThis.fetch = realFetch;
  await dom.uninstall();
});
afterEach(() => {
  FakeEventSource.all = [];
});

const client = (enabled = false) => new Query.QueryClient({ defaultOptions: { queries: { enabled, retry: false } } });
const within = (qc: InstanceType<typeof Query.QueryClient>) => (node: React.ReactNode) =>
  React.createElement(
    Query.QueryClientProvider,
    { client: qc },
    React.createElement(ZoneContext, { value: "UTC" }, React.createElement(Toast.Provider, null, React.createElement(Router.MemoryRouter, null, node))),
  );

const base = { epoch: 0, status: "idle" as const, run: null, usage: { input: 0, cached: 0, output: 0 }, live: null, asks: [], context: null, earlier: 0 };
const MIN = 60_000;
// Midnight UTC today, so the first turn is yesterday at 09:00 and the second today just after midnight.
const TODAY = Math.floor(Date.now() / (1440 * MIN)) * 1440 * MIN;
const YESTERDAY_9 = TODAY - 15 * 60 * MIN;
const VIEW: TaskView = {
  ...base,
  seq: 6,
  items: [
    { kind: "user", seq: 1, at: YESTERDAY_9, text: "Summarize these\n\nAttached in the working folder: a.pdf, notes (2).md" },
    { kind: "tool", seq: 2, callId: "c1", tool: "read", args: { path: "a.pdf" }, state: "ok", output: "" },
    { kind: "assistant", seq: 3, at: YESTERDAY_9 + MIN, text: "Two invoices." },
    { kind: "user", seq: 4, at: TODAY + MIN, text: "And the total?" },
    { kind: "assistant", seq: 5, at: TODAY + 2 * MIN, text: "", thinking: "Add them up." },
    { kind: "assistant", seq: 6, at: TODAY + 3 * MIN, text: "It is 40." },
  ],
};

test("the log is one turn per message: the message set apart, its files as chips, the reply labelled where it starts, each with its time", () => {
  const r = rtl.render(within(client())(React.createElement(Log, { view: VIEW, folder: "projects/home/t_1" })));
  const turns = [...r.container.querySelectorAll(".turn")];
  expect(turns).toHaveLength(2);
  expect(turns[0]!.textContent).not.toContain("Attached in the working folder");
  expect(r.getByText("Summarize these").textContent).toBe("Summarize these");
  const chips = [...turns[0]!.querySelectorAll('[aria-label="Attached files"] a')];
  expect(chips.map((a) => a.textContent?.trim())).toEqual(["a.pdf", "notes (2).md"]);
  expect(new URLSearchParams(chips[1]!.getAttribute("href")!.split("?")[1]).get("file")).toBe("projects/home/t_1/notes (2).md");
  // Each turn: `you` and the message's time, then one label where the reply starts with the final reply's time, and none on the entries after it.
  const times = [
    ["09:00", "09:01"],
    ["00:01", "00:03"],
  ];
  for (const [i, t] of turns.entries()) {
    const labels = [...t.querySelectorAll(".entry > div:first-child")].map((d) => d.textContent);
    expect(labels.slice(0, 2)).toEqual([`you${times[i]![0]}`, `cortex${times[i]![1]}`]);
    expect(labels.slice(2).every((l) => !l)).toBe(true);
  }
  // A day line above the first turn, which is not today's, and where the day changes.
  expect(turns.map((t) => t.firstElementChild?.textContent)).toEqual(["Yesterday", "Today"]);
  r.unmount();
});

test("a message from another task starts a turn, so the reply to it carries its own label and time", () => {
  const view: TaskView = {
    ...VIEW,
    items: [
      ...VIEW.items.slice(3),
      { kind: "notice", seq: 7, at: TODAY + 8 * MIN, source: "task", ref: "t_b", text: 'From "Builder" (/t/t_b):\nThe build is green.' },
      { kind: "assistant", seq: 8, at: TODAY + 9 * MIN, text: "Noted." },
    ],
  };
  const r = rtl.render(within(client())(React.createElement(Log, { view })));
  const turns = [...r.container.querySelectorAll(".turn")];
  expect(turns).toHaveLength(2);
  const labels = [...turns[1]!.querySelectorAll(".entry > div:first-child")].map((d) => d.textContent);
  expect(labels).toEqual(["message00:08", "cortex00:09"]);
  expect(r.getByRole("link", { name: "Builder" }).getAttribute("href")).toBe("/t/t_b");
  r.unmount();
});

test("each follow-up starts its own turn, so it and the reply to it show their times; a system line does not", () => {
  const view: TaskView = {
    ...VIEW,
    items: [
      { kind: "notice", seq: 1, at: TODAY + 1 * MIN, source: "schedule", text: "Follow-up: check the PR" },
      { kind: "assistant", seq: 2, at: TODAY + 2 * MIN, text: "Still open." },
      { kind: "notice", seq: 3, at: TODAY + 3 * MIN, source: "system", text: "Stopped." },
      { kind: "notice", seq: 4, at: TODAY + 61 * MIN, source: "schedule", text: "Follow-up: check the PR" },
      { kind: "assistant", seq: 5, at: TODAY + 62 * MIN, text: "Merged." },
    ],
  };
  const r = rtl.render(within(client())(React.createElement(Log, { view })));
  const turns = [...r.container.querySelectorAll(".turn")].map((t) => [...t.querySelectorAll(".entry > div:first-child")].map((d) => d.textContent));
  expect(turns).toEqual([
    ["schedule00:01", "cortex00:02", "system"],
    ["schedule01:01", "cortex01:02"],
  ]);
  r.unmount();
});

test("a finished turn folds its calls and the reasoning between them into one line, with the reply's reasoning; a call waiting for approval stays out", () => {
  const view: TaskView = {
    ...base,
    seq: 6,
    items: [
      { kind: "user", seq: 1, at: TODAY, text: "Tidy up" },
      { kind: "assistant", seq: 2, at: TODAY, text: "", thinking: "List first." },
      { kind: "tool", seq: 3, callId: "c1", tool: "bash", args: { command: "ls" }, state: "ok", output: "" },
      { kind: "tool", seq: 4, callId: "c2", tool: "write", args: { path: "a.md" }, state: "ok", output: "" },
      { kind: "assistant", seq: 5, at: TODAY, text: "Done.", thinking: "Say so." },
    ],
  };
  const r = rtl.render(within(client())(React.createElement(Log, { view })));
  // What can be reached without opening anything: one fold, no loose Reasoning.
  expect(
    r
      .getAllByRole("button", { expanded: false })
      .filter((b) => !b.closest("[inert]"))
      .map((b) => b.textContent),
  ).toEqual(["Wrote 1 file and ran 1 command"]);
  expect(r.getByText("Done.")).toBeTruthy();
  // Opened, each step and each piece of reasoning opens on its own.
  rtl.fireEvent.click(r.getByRole("button", { name: /Wrote 1 file/ }));
  const reasoning = r.getAllByRole("button", { name: "Reasoning" });
  expect(reasoning).toHaveLength(2);
  for (const b of reasoning) rtl.fireEvent.click(b);
  expect(reasoning.every((b) => b.getAttribute("aria-expanded") === "true")).toBe(true);
  expect(r.getByText("List first.")).toBeTruthy();
  expect(r.getByText("Say so.")).toBeTruthy();
  expect(r.getAllByRole("button", { name: /^(Ran|Wrote)$/ }).length).toBe(2);
  r.unmount();

  const waiting: TaskView = { ...view, items: [...view.items.slice(0, 4), { kind: "tool", seq: 5, callId: "c3", tool: "bash", args: { command: "rm a" }, state: "waiting", output: "" }] };
  const w = rtl.render(within(client())(React.createElement(Log, { view: waiting })));
  expect(w.container.textContent).toContain("Wrote 1 file and ran 1 command");
  expect(w.container.textContent).toContain("rm a");
  w.unmount();
});

test("a refused call the same tool then gets right reads as retried; a command that ran and failed stays failed", () => {
  const view: TaskView = {
    ...base,
    seq: 4,
    items: [
      { kind: "user", seq: 1, at: TODAY, text: "Every Monday" },
      { kind: "tool", seq: 2, callId: "c1", tool: "schedule", args: { title: "Check" }, state: "error", output: "NOT RUN: Give exactly one timing." },
      { kind: "tool", seq: 3, callId: "c2", tool: "schedule", args: { title: "Check" }, state: "ok", output: "Set" },
      { kind: "assistant", seq: 4, at: TODAY, text: "Set." },
    ],
  };
  const r = rtl.render(within(client())(React.createElement(Log, { view })));
  expect(r.container.textContent).toContain("Suggested 1 schedule · 1 retried");
  expect(r.container.textContent).not.toContain("failed");
  r.unmount();
  const ran: TaskView = {
    ...view,
    items: [
      view.items[0]!,
      { kind: "tool", seq: 2, callId: "c1", tool: "bash", args: { command: "bun test" }, state: "error", output: "1 fail\n[Exit code 1]" },
      { kind: "tool", seq: 3, callId: "c2", tool: "bash", args: { command: "ls" }, state: "ok", output: "a" },
      view.items[3]!,
    ],
  };
  const b = rtl.render(within(client())(React.createElement(Log, { view: ran })));
  expect(b.container.textContent).toContain("Ran 2 commands · 1 failed");
  b.unmount();
});

test("editing a message with attached files edits the text alone and sends the files again", async () => {
  const sent: string[] = [];
  const r = rtl.render(within(client())(React.createElement(Log, { view: VIEW, onRetry: async (_seq, text) => void sent.push(text) })));
  rtl.fireEvent.click(r.getAllByLabelText("Edit and retry")[0]!);
  const box = r.getByLabelText("Edit message") as HTMLTextAreaElement;
  expect(box.value).toBe("Summarize these");
  rtl.fireEvent.change(box, { target: { value: "Summarize both" } });
  await rtl.act(async () => void rtl.fireEvent.click(r.getByText("Retry")));
  expect(sent).toEqual(["Summarize both\n\nAttached in the working folder: a.pdf, notes (2).md"]);
  r.unmount();
});

const NEEDS: NeedsYou = {
  tasks: [{ taskId: "t_a", title: "Clean the build folder", count: 2, since: 1 }],
  failed: [{ runId: "r1", taskId: "t_f", taskTitle: "", error: "The model did not answer.", at: 1 }],
  schedules: [{ id: "w_1", title: "Inbox", error: "The connection mail is not connected.", at: 1 }],
  suggested: { notes: 2, skills: 1, schedules: 0 },
};

test("Needs you has one row per waiting task, linking to it with its project and count; suggestions link to where they are kept; a failing schedule links to Scheduled", () => {
  const r = rtl.render(within(client())(React.createElement(NeedsYouList, { data: NEEDS, projectOf: (id) => (id === "t_a" ? "Website" : null) })));
  expect(r.getByRole("heading").textContent).toBe("Needs you · 4");
  expect(r.container.querySelector('a[href="/settings/memory"]')?.textContent).toContain("2 notes and 1 skill suggested");
  expect(r.container.querySelector('a[href="/scheduled"]')).toBeNull();
  expect(r.container.querySelector('a[href="/scheduled#w_1"]')).not.toBeNull();
  expect(r.container.textContent).toContain("The connection mail is not connected.");
  const [waiting, failed] = [...r.container.querySelectorAll('a[href^="/t/"]')];
  expect(waiting!.getAttribute("href")).toBe("/t/t_a");
  expect(waiting!.textContent).toContain("Clean the build folder");
  expect(waiting!.textContent).toContain("2 waiting");
  expect(r.container.textContent).toContain("Website · ");
  expect(failed!.getAttribute("href")).toBe("/t/t_f");
  expect(failed!.textContent).toContain("Untitled");
  r.unmount();
});

test("a task's view is never shown under another task, and a page loaded for the task left behind is dropped", async () => {
  let page: (v: unknown) => void = () => {};
  globalThis.fetch = (() => new Promise((resolve) => (page = (v) => resolve(new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } }))))) as never;
  const qc = client();
  const renders: [string, boolean][] = [];
  const r = rtl.renderHook(
    ({ id }: { id: string }) => {
      const live = hooks.useLive(id);
      renders.push([id, !!live.view]);
      return live;
    },
    { initialProps: { id: "t_a" }, wrapper: ({ children }) => within(qc)(children) },
  );
  const a = FakeEventSource.all.at(-1)!;
  rtl.act(() => a.send({ type: "snapshot", view: { ...base, seq: 9, earlier: 5, items: [{ kind: "user", seq: 9, at: Date.now(), text: "in A" }] } }));
  expect(r.result.current.view?.items).toHaveLength(1);
  const late = r.result.current.loadEarlier();

  r.rerender({ id: "t_b" });
  // Not even the first render with the new id, before the effect reopens the stream, holds A's view.
  expect(renders.filter(([id]) => id === "t_b")).not.toContainEqual(["t_b", true]);
  expect(a.readyState).toBe(2);
  const b = FakeEventSource.all.at(-1)!;
  expect(b.url).toBe("/api/stream?task=t_b");
  rtl.act(() => b.send({ type: "snapshot", view: { ...base, seq: 20, earlier: 5, items: [{ kind: "user", seq: 20, at: Date.now(), text: "in B" }] } }));
  await rtl.act(async () => {
    page({ items: [{ kind: "user", seq: 2, at: Date.now(), text: "earlier in A" }], earlier: 0 });
    await late;
  });
  expect(r.result.current.view?.items.map((i) => i.kind === "user" && i.text)).toEqual(["in B"]);
  r.unmount();
});

test("a change on the stream refetches what it touches: a task Needs you, a time zone the one every tab shows", async () => {
  const qc = client();
  for (const key of ["needs", "timezone"]) qc.setQueryData([key], []);
  const stale = (key: string) => qc.getQueryState([key])?.isInvalidated;
  const r = rtl.renderHook(() => hooks.useLive(null), { wrapper: ({ children }) => within(qc)(children) });
  const send = (resource: "task" | "zone") => rtl.act(() => FakeEventSource.all.at(-1)!.send({ type: "changed", resource, id: "x" }));
  send("task");
  await rtl.waitFor(() => expect(stale("needs")).toBe(true));
  expect(stale("timezone")).toBe(false);
  send("zone");
  await rtl.waitFor(() => expect(stale("timezone")).toBe(true));
  r.unmount();
});

const summary = (id: string): TaskSummary => ({
  id,
  projectId: "p_home",
  kind: "chat",
  parentId: null,
  scheduleId: null,
  title: "",
  status: "idle",
  updatedAt: 1,
  mode: "strict",
  browser: null,
  providerId: null,
  model: "m",
  userWrote: false,
});

test("a task missing from a stale list is looked up again before it is called gone", async () => {
  let lists = 0;
  globalThis.fetch = (async () => (lists++, new Response(JSON.stringify([summary("t_new")]), { headers: { "content-type": "application/json" } }))) as never;
  const qc = client(true);
  qc.setQueryData(["tasks"], [summary("t_old")]);
  const made = rtl.renderHook(() => hooks.useTaskGone("t_new"), { wrapper: ({ children }) => within(qc)(children) });
  expect(made.result.current).toBe(false);
  await rtl.waitFor(() => expect(lists).toBeGreaterThan(0));
  expect(made.result.current).toBe(false);
  made.unmount();

  const deleted = rtl.renderHook(() => hooks.useTaskGone("t_old"), { wrapper: ({ children }) => within(qc)(children) });
  await rtl.waitFor(() => expect(deleted.result.current).toBe(true));
  deleted.unmount();
});

test("children started together read as one block with a tally, and children that end together as one entry, each reply behind its own fold", () => {
  const qc = client();
  // The child that waits on the user is the one Needs you names.
  qc.setQueryData(["needs"], { tasks: [{ taskId: "t_c3" }], failed: [], schedules: [], suggested: { notes: 0, skills: 0, schedules: 0 } } as unknown as NeedsYou);
  const agent = (n: number, state: "running" | "done") => ({
    kind: "tool" as const,
    seq: n + 1,
    callId: `a${n}`,
    tool: "agent",
    args: { title: `Part ${n}` },
    state: "ok" as const,
    output: "",
    child: { id: `t_c${n}`, state },
  });
  const notice = (n: number) => ({
    kind: "notice" as const,
    seq: 10 + n,
    at: TODAY,
    source: "child" as const,
    ref: `t_c${n}`,
    text: `Child task "Part ${n}" finished:\nReply ${n}.`,
    child: { id: `t_c${n}`, state: "done" as const },
  });
  const view: TaskView = {
    ...base,
    status: "running",
    seq: 20,
    items: [{ kind: "user", seq: 1, at: TODAY, text: "Split it" }, agent(1, "done"), agent(2, "running"), agent(3, "running"), notice(4), notice(5)],
  };
  const r = rtl.render(within(qc)(React.createElement(Log, { view })));
  expect(r.getByText(/^3 child tasks · /).textContent).toBe("3 child tasks · 1 needs you, 1 working, 1 done");
  expect(r.getByText("2 child tasks ended")).toBeTruthy();
  // Opening one reply leaves the other closed.
  const replies = r.getAllByRole("button", { name: "Reply" });
  rtl.fireEvent.click(replies[0]!);
  expect(replies.map((b) => b.getAttribute("aria-expanded"))).toEqual(["true", "false"]);
  // The title names the child and links to it.
  expect(r.getByRole("link", { name: "Part 4" }).getAttribute("href")).toBe("/t/t_c4");
  r.unmount();
});

test("a child waiting on the user shows its approval under its line in the parent, and Run decides the child's action", async () => {
  const qc = client(true);
  const asks: string[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } });
    if (String(url).includes("/needs"))
      return json({ tasks: [{ taskId: "t_c1", title: "Part 1", count: 1, since: TODAY }], failed: [], schedules: [], suggested: { notes: 0, skills: 0, schedules: 0 } });
    if (String(url).includes("/tasks/t_c1/items"))
      return json({ earlier: 0, items: [{ kind: "tool", seq: 4, callId: "b1", tool: "bash", args: { command: "rm -rf build" }, state: "waiting", actionId: "act_1" }] });
    if (String(url).includes("/actions/")) return (asks.push(`${String(url).split("/actions/")[1]} ${init?.body}`), json({ state: "approved" }));
    return json([]);
  }) as never;
  const agent = (n: number) => ({
    kind: "tool" as const,
    seq: n + 1,
    callId: `a${n}`,
    tool: "agent",
    args: { title: `Part ${n}` },
    state: "ok" as const,
    output: "",
    child: { id: `t_c${n}`, state: "running" as const },
  });
  const view: TaskView = { ...base, status: "running", seq: 9, items: [{ kind: "user", seq: 1, at: TODAY, text: "Split it" }, agent(1), agent(2)] };
  const r = rtl.render(within(qc)(React.createElement(Log, { view })));
  const approve = await r.findByRole("button", { name: "Run" });
  expect(r.container.textContent).toContain("rm -rf build");
  await rtl.act(async () => void rtl.fireEvent.click(approve));
  expect(asks).toEqual(['act_1 {"decision":"approve"}']);
  r.unmount();
  globalThis.fetch = realFetch;
});

test("a long run still working folds its earlier steps and shows only the latest, so the page stays short", async () => {
  const { rows } = await import("../src/components/log/rows.tsx");
  const step = (n: number, state = "ok") => ({ kind: "tool", seq: n, callId: `c${n}`, tool: "bash", args: { command: `echo ${n}` }, state });
  const keys = (items: unknown[], run: object | null = { model: "fake" }) => rows({ items, run, live: null } as unknown as TaskView, {}).map((r) => r.key);
  const steps = Array.from({ length: 8 }, (_, n) => step(n + 1));
  expect(keys(steps)).toEqual(["steps:c1", "c6", "c7", "c8"]);
  expect(keys(steps.slice(0, 4))).toEqual(["c1", "c2", "c3", "c4"]);
  // A call that waits on the user is never folded away.
  expect(keys([step(1), step(2), step(3, "waiting"), ...steps.slice(3)])).toEqual(["steps:c1", "c3", "c4", "c5", "c6", "c7", "c8"]);
  expect(keys(steps, null)).toEqual(["steps:c1"]);
});
