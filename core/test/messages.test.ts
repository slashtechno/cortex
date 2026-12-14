// Messages between tasks: message_task delivers a notice from the sender, never the user's words, once per target per user message.
import { expect, test } from "bun:test";
import { parseTaskMessage, RECOMMENDED_LIMITS, taskMessage } from "@cortex/shared";
import type { StreamRequest } from "../src/ports/model.ts";
import { askedBy } from "../src/loop/call.ts";
import { check } from "../src/gate/index.ts";
import { fakeReviewer } from "../src/adapters/fake/web.ts";
import { asked, lastSent, pendingAction, rig, sent, settled, texts, until, view, waiting } from "./helpers.ts";

const lastText = (r: StreamRequest) => texts(r).at(-1) ?? "";
const send = (task: string, text: string) => ({ tool: "message_task", args: { task, text } });

test("an idle task runs on a message, attended, and reads it as a notice from the sender, not as the user's ask", async () => {
  const r = rig([{ text: "noted" }]);
  const a = r.store.createTask({ model: "fake", title: "Alpha", mode: "auto" });
  const b = r.store.createTask({ model: "fake", title: "Beta", mode: "auto" });
  expect(r.tasks.message(a, b.id, "Build is green.")).toEqual({ ok: true, output: `Sent to "Beta" (/t/${b.id}).` });
  const v = await settled(r.store, b.id);
  expect(v.items[0]).toMatchObject({ kind: "notice", source: "task", ref: a.id, text: `From "Alpha" (/t/${a.id}):\nBuild is green.` });
  expect(texts(r.model.requests[0]!).at(-1)).toBe(`[task] From "Alpha" (/t/${a.id}):\nBuild is green.`);
  expect(r.store.recentRuns(5).find((x) => x.taskId === b.id)).toMatchObject({ trigger: "task" });
  expect(r.store.events(b.id).find((e) => e.type === "run.started")).toMatchObject({ data: { attended: true } });
  expect(askedBy(r.store, b)).toEqual([]);
  r.close();
});

test("a running task reads a message at its next step; a parked one after the decision", async () => {
  let release!: () => void;
  const r = rig([{ text: "first", gate: new Promise((ok) => (release = ok)) }, { text: "second" }, { text: "", calls: [{ tool: "bash", args: { command: "touch x" } }] }, { text: "after" }]);
  const a = r.store.createTask({ model: "fake", title: "Alpha", mode: "auto" });
  const b = r.store.createTask({ model: "fake", title: "Beta", mode: "strict" });
  r.send(b.id, "one");
  await asked(r.model, 1);
  r.tasks.message(a, b.id, "live");
  release();
  await settled(r.store, b.id);
  expect(r.model.requests[1]!.messages.some((m) => m.role === "user" && m.text.includes('[task] From "Alpha"'))).toBe(true);

  r.send(b.id, "two");
  const w = await waiting(r.store, b.id);
  // Another sender, since Alpha already sent once without a user message in between.
  const c = r.store.createTask({ model: "fake", title: "Gamma", mode: "auto" });
  expect(r.tasks.message(c, b.id, "while parked").ok).toBe(true);
  expect(r.store.liveRun(b.id)?.status).toBe("parked");
  r.runner.decide(pendingAction(w), "approve");
  await settled(r.store, b.id);
  expect(
    sent(r.model.requests[3]!)
      .slice(-3)
      .map((m) => m.role),
  ).toEqual(["assistant", "tool", "user"]);
  expect(lastText(r.model.requests[3]!)).toContain("while parked");
  r.close();
});

test("a second message to the same task before the user writes again is not sent; self, Home, children and missing tasks are refused", async () => {
  const r = rig(() => ({ text: "ok" }));
  const a = r.store.createTask({ model: "fake", title: "Alpha", mode: "auto" });
  const b = r.store.createTask({ model: "fake", title: "Beta", mode: "auto" });
  r.send(a.id, "tell Beta");
  await settled(r.store, a.id);
  expect(r.tasks.message(a, b.id, "one").ok).toBe(true);
  expect(r.tasks.message(a, b.id, "two")).toEqual({ ok: false, output: "Already sent to this task since the user's last message." });
  await settled(r.store, b.id);
  r.send(a.id, "tell Beta again");
  await settled(r.store, a.id);
  expect(r.tasks.message(a, b.id, "three").ok).toBe(true);
  await settled(r.store, b.id);
  expect(
    view(r.store, b.id)
      .items.filter((i) => i.kind === "notice")
      .map((i) => i.kind === "notice" && i.text.split("\n")[1]),
  ).toEqual(["one", "three"]);

  const child = r.tasks.spawnChild(a, { title: "c", prompt: "p" });
  await settled(r.store, child.id);
  expect(r.tasks.message(a, a.id, "x").output).toStartWith("NOT SENT: this is the task itself");
  expect(r.tasks.message(a, r.store.homeTask().id, "x").output).toStartWith("NOT SENT: Home");
  expect(r.tasks.message(a, child.id, "x").output).toStartWith("NOT SENT: a child task");
  expect(r.tasks.message(a, "t_missing", "x").output).toBe("NOT SENT: there is no task t_missing.");
  r.close();
});

test("the gate: Strict asks, Auto sends, a deny rule denies, and an unattended run stages", async () => {
  const input = { kind: "message" as const, summary: "message to /t/x: hi" };
  const base = { tool: "message_task", rules: [], reviewer: () => fakeReviewer(() => true), signal: new AbortController().signal, reviewMs: RECOMMENDED_LIMITS.reviewerSeconds * 1000 };
  expect(await check(input, { ...base, mode: "strict", attended: true })).toMatchObject({ verdict: "ask", reason: "Strict asks before every message to another task." });
  expect(await check(input, { ...base, mode: "auto", attended: true })).toMatchObject({ verdict: "run", by: "mode" });
  const deny = [{ id: "r1", tool: "message_task", pattern: null, verdict: "deny" as const, createdAt: 0 }];
  expect(await check(input, { ...base, rules: deny, mode: "auto", attended: true })).toMatchObject({ verdict: "deny", by: "rule" });
  const ask = [{ ...deny[0]!, verdict: "ask" as const }];
  expect(await check(input, { ...base, rules: ask, mode: "auto", attended: true })).toMatchObject({ verdict: "ask", by: "rule" });
  expect(await check(input, { ...base, mode: "strict", attended: false })).toMatchObject({ verdict: "stage" });
});

test("message_task through the loop: Strict waits for approval, Auto sends at once and links the receiver", async () => {
  const ids = { b: "" };
  const r = rig((req) => (lastSent(req).role === "tool" ? { text: "done" } : { text: "", calls: [send(`/t/${ids.b}`, "hello")] }));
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
  r.close();
});

test("two tasks messaging each other stop: once per user message, and past the runs-in-a-row limit the receiver waits", async () => {
  const ids = { a: "", b: "" };
  // Each task answers a message by messaging the other back.
  const r = rig((req) => {
    if (lastSent(req).role === "tool") return { text: "ok" };
    const isA = texts(req).some((t) => t.startsWith("go"));
    return { text: "", calls: [send(isA ? ids.b : ids.a, "ping")] };
  });
  r.settings.update({ jobRunsInARow: 1 });
  ids.a = r.store.createTask({ model: "fake", title: "Alpha", mode: "auto" }).id;
  ids.b = r.store.createTask({ model: "fake", title: "Beta", mode: "auto" }).id;
  r.send(ids.a, "go");
  // Alpha → Beta → Alpha, whose second send to Beta in the same turn is not sent.
  const a = await until(r.store, ids.a, (x) => x.items.filter((i) => i.kind === "tool").length === 2 && !r.store.liveRun(ids.a));
  expect(a.items.filter((i) => i.kind === "tool").map((i) => i.kind === "tool" && i.output)).toEqual([`Sent to "Beta" (/t/${ids.b}).`, "Already sent to this task since the user's last message."]);
  await settled(r.store, ids.b);

  // A new user message in Alpha sends again, but Beta's last run already came from a task, so it waits for its user.
  r.send(ids.a, "go again");
  await settled(r.store, ids.a);
  const b = await until(r.store, ids.b, (x) => x.items.at(-1)?.kind === "notice" && x.items.at(-1)!.kind === "notice" && (x.items.at(-1) as { source: string }).source === "system");
  expect(b.items.at(-1)).toMatchObject({ text: "Not started: the last 1 run in a row came from jobs, child tasks or other tasks. Reply to continue." });
  expect(r.store.recentRuns(20).filter((x) => x.taskId === ids.b)).toHaveLength(1);
  r.close();
});

test("runs in a row are counted up to the limit asked for, however high it is set", () => {
  const r = rig([]);
  const t = r.store.createTask({ model: "fake" });
  const run = (trigger: "message" | "job") => r.store.finishRun(r.store.queueRun(t.id, trigger).id, "done");
  run("message");
  const runs = 150;
  for (let i = 0; i < runs; i++) run("job");
  expect(r.store.noticeRunsInARow(t.id, Number.POSITIVE_INFINITY)).toBe(runs);
  expect(r.store.noticeRunsInARow(t.id, runs - 1)).toBe(runs - 1);
  r.close();
});

test("a relayed message keeps its own sender: only the first line names one", () => {
  const inner = taskMessage("Gamma", "t_g", "hi");
  expect(parseTaskMessage(taskMessage("Alpha", "t_a", `Passing this on:\n${inner}`))).toEqual({ title: "Alpha", taskId: "t_a", text: `Passing this on:\n${inner}` });
  expect(parseTaskMessage(taskMessage('Say "hi" (/t/x):', "t_a", "body"))).toMatchObject({ title: 'Say "hi" (/t/x):', taskId: "t_a", text: "body" });
  expect(parseTaskMessage("Job ended")).toBeNull();
});
