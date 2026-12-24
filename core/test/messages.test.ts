// Messages between tasks: message_task delivers a notice from the sender, never the user's words.
import { expect, test } from "bun:test";
import { parseTaskMessage, taskMessage } from "@cortex/shared";
import type { StreamRequest } from "../src/ports/model.ts";
import { askedBy } from "../src/loop/call.ts";
import { asked, lastSent, pendingAction, rig, sent, settled, texts, until, view, waiting, recentRuns } from "./helpers.ts";

const lastText = (r: StreamRequest) => texts(r).at(-1) ?? "";
const send = (task: string, text: string) => ({ tool: "message_task", args: { task, text } });

test("an idle task runs on a message, attended, and reads it as a notice from the sender, not as the user's ask", async () => {
  await using r = rig([{ text: "noted" }]);
  const a = r.store.createTask({ model: "fake", title: "Alpha", mode: "auto" });
  const b = r.store.createTask({ model: "fake", title: "Beta", mode: "auto" });
  expect(r.tasks.message(a, b.id, "Build is green.", "c1")).toEqual({ ok: true, output: `Sent to "Beta" (/t/${b.id}).` });
  const v = await settled(r.store, b.id);
  expect(v.items[0]).toMatchObject({ kind: "notice", source: "task", ref: a.id, text: `From "Alpha" (/t/${a.id}):\nBuild is green.` });
  expect(texts(r.model.requests[0]!).at(-1)).toBe(`[task] From "Alpha" (/t/${a.id}):\nBuild is green.`);
  expect(recentRuns(r.store).find((x) => x.taskId === b.id)).toMatchObject({ trigger: "task" });
  expect(r.store.events(b.id).find((e) => e.type === "run.started")).toMatchObject({ data: { attended: true } });
  expect(askedBy(r.store, b)).toEqual([]);
});

test("a running task reads a message at its next step; a parked one after the decision", async () => {
  let release!: () => void;
  await using r = rig([{ text: "first", gate: new Promise((ok) => (release = ok)) }, { text: "second" }, { text: "", calls: [{ tool: "bash", args: { command: "touch x" } }] }, { text: "after" }]);
  const a = r.store.createTask({ model: "fake", title: "Alpha", mode: "auto" });
  const b = r.store.createTask({ model: "fake", title: "Beta", mode: "strict" });
  r.send(b.id, "one");
  await asked(r.model, 1);
  r.tasks.message(a, b.id, "live", "c1");
  release();
  await settled(r.store, b.id);
  expect(r.model.requests[1]!.messages.some((m) => m.role === "user" && m.text.includes('[task] From "Alpha"'))).toBe(true);

  r.send(b.id, "two");
  const w = await waiting(r.store, b.id);
  expect(r.tasks.message(a, b.id, "while parked", "c2").ok).toBe(true);
  expect(r.store.liveRun(b.id)?.status).toBe("parked");
  r.runner.decide(pendingAction(w), "approve");
  await settled(r.store, b.id);
  expect(
    sent(r.model.requests[3]!)
      .slice(-3)
      .map((m) => m.role),
  ).toEqual(["assistant", "tool", "user"]);
  expect(lastText(r.model.requests[3]!)).toContain("while parked");
});

test("a task may message another again, a rerun call sends once, and self, children and missing tasks are refused", async () => {
  await using r = rig(() => ({ text: "ok" }));
  const a = r.store.createTask({ model: "fake", title: "Alpha", mode: "auto" });
  const b = r.store.createTask({ model: "fake", title: "Beta", mode: "auto" });
  for (const [text, call] of [
    ["one", "c1"],
    ["one", "c1"],
    ["two", "c2"],
  ] as const) {
    expect(r.tasks.message(a, b.id, text, call).ok).toBe(true);
    await settled(r.store, b.id);
  }
  expect(view(r.store, b.id).items.flatMap((i) => (i.kind === "notice" ? [i.text.split("\n")[1]] : []))).toEqual(["one", "two"]);

  const child = r.tasks.spawnChild(a, { title: "c", prompt: "p" });
  await settled(r.store, child.id);
  expect(r.tasks.message(a, a.id, "x", "c3").output).toStartWith("NOT SENT: this is the task itself");
  expect(r.tasks.message(a, child.id, "x", "c4").output).toStartWith("NOT SENT: a child task");
  expect(r.tasks.message(a, "t_missing", "x", "c5").output).toBe("NOT SENT: there is no task t_missing.");
});

test("message_task through the loop: Strict waits for approval, Auto sends at once and links the receiver", async () => {
  const ids = { b: "" };
  await using r = rig((req) => (lastSent(req).role === "tool" ? { text: "done" } : { text: "", calls: [send(`/t/${ids.b}`, "hello")] }));
  const strict = r.store.createTask({ model: "fake", title: "Strict sender", mode: "strict" });
  const auto = r.store.createTask({ model: "fake", title: "Auto sender", mode: "auto" });
  ids.b = r.store.createTask({ model: "fake", title: "Beta", mode: "auto" }).id;
  r.send(strict.id, "go");
  await waiting(r.store, strict.id);
  expect(view(r.store, ids.b).items).toHaveLength(0);
  r.send(auto.id, "go");
  const v = await settled(r.store, auto.id);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ tool: "message_task", state: "ok", output: `Sent to "Beta" (/t/${ids.b}).` });
  await until(r.store, ids.b, (x) => x.items.some((i) => i.kind === "notice" && i.ref === auto.id));
  // The message starts a run in Beta; the store closes only after it ends.
  await settled(r.store, ids.b);
});

test("two tasks answering each other stop at the limit", async () => {
  const ids = { a: "", b: "" };
  await using r = rig((req) => {
    if (lastSent(req).role === "tool") return { text: "ok" };
    return { text: "", calls: [send(texts(req).some((t) => t.startsWith("go")) ? ids.b : ids.a, "ping")] };
  });
  r.settings.update({ taskMessages: 3 });
  const task = (title: string) => r.store.createTask({ model: "fake", title, mode: "auto" });
  ids.a = task("Alpha").id;
  ids.b = task("Beta").id;
  const refused = (id: string) => view(r.store, id).items.filter((i) => i.kind === "tool" && i.output?.startsWith("NOT SENT: tasks have answered each other 3 times"));
  r.send(ids.a, "go");
  await until(r.store, ids.b, () => refused(ids.b).length === 1);
  await settled(r.store, ids.b);
  await settled(r.store, ids.a);
  expect([ids.a, ids.b].map((id) => view(r.store, id).items.filter((i) => i.kind === "notice").length)).toEqual([1, 2]);
});

test("a job's end does not start the count of messages over, the user's words do, and reports that answer nothing never reach the limit", async () => {
  await using r = rig(() => ({ text: "ok" }));
  r.settings.update({ taskMessages: 3 });
  const a = r.store.createTask({ model: "fake", title: "Alpha", mode: "auto" });
  const hub = r.store.createTask({ model: "fake", title: "Hub", mode: "auto" });
  const answered = (hops: number) => r.store.append(a.id, "notice", { source: "task", ref: hub.id, text: "ping", hops });
  answered(3);
  r.store.append(a.id, "notice", { source: "job", text: "Job ended" });
  expect(r.tasks.message(a, hub.id, "x", "c1").ok).toBe(false);
  r.store.append(a.id, "message.user", { text: "carry on", requestId: "carry-on-1" });
  for (let i = 0; i < 5; i++) expect(r.tasks.message(a, hub.id, "report", `r${i}`).ok).toBe(true);

  r.settings.update({ taskMessages: 0 });
  answered(500);
  expect(r.tasks.message(a, hub.id, "x", "c2").ok).toBe(true);
  await settled(r.store, hub.id);
});

test("a relayed message keeps its own sender: only the first line names one", () => {
  const inner = taskMessage("Gamma", "t_g", "hi");
  expect(parseTaskMessage(taskMessage("Alpha", "t_a", `Passing this on:\n${inner}`))).toEqual({ title: "Alpha", taskId: "t_a", text: `Passing this on:\n${inner}` });
  expect(parseTaskMessage(taskMessage('Say "hi" (/t/x):', "t_a", "body"))).toMatchObject({ title: 'Say "hi" (/t/x):', taskId: "t_a", text: "body" });
  expect(parseTaskMessage("Job ended")).toBeNull();
});
